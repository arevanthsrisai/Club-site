import { FieldValue, type DocumentSnapshot, type DocumentData } from 'firebase-admin/firestore';
import { getAdminContext, forbidden, logServerActivity, unauthorized, type ServerAuthContext } from '@/lib/serverAuthz';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { friendlyImageUrl, isAssetId, sanitizeImageName } from '@/lib/imageStash';
import { ImageUploadError, canDeleteFromStash, readImageUpload } from '@/lib/imageStashServer';
import { hasRawImageReference } from '@/lib/imageReferences';
import { deleteObjectPermanent, extFor, getStorageConfig, uploadObject, validateKey } from '@/lib/objectStorage';

type Cleanup = { phase: 'cleanup'; keys: string[]; rollback: boolean; preserved: boolean };
type Journal = { phase: 'uploading'; key: string; startedAt: number } | Cleanup;
type RouteContext = { params: Promise<{ id: string }> };
const owned = (key: unknown): key is string => typeof key === 'string' && key.startsWith('image-stash/') && validateKey(key);
const rollback = (key: string): Cleanup => ({ phase:'cleanup', keys:[key], rollback:true, preserved:false });
const pending = (error: string, status = 503) => Response.json({ code:'ReplacementCleanupPending', error }, {status});

function obsolete(asset: DocumentData): Cleanup {
    const extras: unknown[] = [asset.thumbnailKey, asset.originalKey, ...(Array.isArray(asset.variantKeys) ? asset.variantKeys : [])].filter(x => x != null);
    const key: unknown = asset.key;
    if (!owned(key) || asset.source === 'imported') {
        return {phase:'cleanup', keys:[], rollback:false, preserved:Boolean(key || asset.externalUrl || extras.length)};
    }
    // Only explicitly recorded siblings of this upload's server-generated UUID are owned.
    const family = key.match(/^image-stash\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-/i)?.[0];
    const variants = extras.filter((value): value is string => Boolean(family && owned(value) && value.startsWith(family)));
    if (variants.length > 16) throw new Error('Too many recorded variants.');
    return {phase:'cleanup', keys:[...new Set([...variants,key])], rollback:false, preserved:extras.length !== variants.length};
}

async function finish(snap: DocumentSnapshot, job: Cleanup) {
    const current = snap.get('replacement') as Journal | undefined;
    if (!snap.updateTime || current?.phase !== 'cleanup' || current.rollback !== job.rollback ||
        current.keys.length !== job.keys.length || current.keys.some((key, i) => key !== job.keys[i]) ||
        job.keys.some(key => !owned(key) || key === snap.get('key'))) throw new Error('Invalid or changed cleanup record.');
    let preserved = job.preserved;
    let removed = 0;
    if (job.keys.length) {
        const config = getStorageConfig();
        if (!config) throw new Error('Storage not configured.');
        // A direct usage pins the full old family; friendly URLs follow the current record.
        if (!job.rollback && (await Promise.all(job.keys.map(key => {
            const path = key.split('/').map(encodeURIComponent).join('/');
            return hasRawImageReference(key, snap.id, [
                `${config.endpoint}/${config.bucketName}/${path}`,
                `https://${config.bucketName}.${new URL(config.endpoint).host}/${path}`,
            ]);
        }))).some(Boolean)) preserved = true;
        else for (const key of job.keys) {
            await deleteObjectPermanent(config, key, false, true);
            removed++;
        }
    }
    await snap.ref.update({replacement:FieldValue.delete()}, {lastUpdateTime:snap.updateTime});
    return {preserved, removed};
}

async function complete(snap: DocumentSnapshot, job: Cleanup, ctx: ServerAuthContext) {
    try {
        const result = await finish(snap, job);
        await logServerActivity(ctx.uid, ctx.name, job.rollback ? 'ROLL_BACK_IMAGE_REPLACEMENT' : 'REPLACE_IMAGE_ASSET', {
            assetId:snap.id, previousFilesPreserved:result.preserved, obsoleteKeysRemoved:result.removed,
        });
        const asset = job.rollback ? undefined : {
            id: snap.id, url: friendlyImageUrl(snap.id), key: snap.get('key'), filename: snap.get('filename'),
            contentType: snap.get('contentType'), size: snap.get('size'), checksum: snap.get('checksum'),
        };
        return Response.json({ok:true, asset, message:job.rollback
            ? 'Cleanup finished. The original image is unchanged. You can retry replacement.'
            : result.preserved ? 'Image replaced. Shared or externally owned files were retained.'
                : 'Image replaced. Obsolete storage versions have been removed.'});
    } catch {
        console.error('[image-stash] Replacement cleanup incomplete.');
        return pending(job.rollback ? 'The original is unchanged, but staged upload cleanup is pending. Use Retry cleanup.'
            : 'The new image is active, but storage cleanup did not finish. Use Retry cleanup; no upload is needed.');
    }
}

export async function POST(request: Request, context: RouteContext) {
    try {
        const ctx = await getAdminContext(request);
        if (!ctx) return unauthorized();
        if (!canDeleteFromStash(ctx)) return forbidden('gallery.manage');
        const {id} = await context.params;
        if (!isAssetId(id)) return Response.json({error:'Invalid image asset id.'},{status:400});
        const config = getStorageConfig();
        if (!config) return Response.json({error:'Image storage is not configured.'},{status:503});
        const ref = getAdminFirestore().collection('image_assets').doc(id);
        const snap = await ref.get();
        if (!snap.updateTime) return Response.json({error:'Image not found.'},{status:404});
        const previous = snap.data()!;
        if (previous.deleting) return Response.json({error:'Finish deleting this image first.'},{status:409});
        if (previous.replacement) return pending('A replacement is already recorded. Use Retry cleanup before uploading again.',409);
        const upload = await readImageUpload(request);
        const ext = upload.optimized.ext || extFor(upload.optimized.contentType);
        const key = `image-stash/${crypto.randomUUID()}-${sanitizeImageName(upload.file.name)}${ext}`;
        if (!owned(key)) throw new Error('Invalid staging key.');
        const job = obsolete(previous);
        const replacement: Journal = {phase:'uploading', key, startedAt:Date.now()};
        // Persist the staging key before writing to B2; compare-and-swap also prevents concurrent deletion.
        const reservation = await ref.update({replacement}, {lastUpdateTime:snap.updateTime});
        let putAcknowledged = false;
        try {
            await uploadObject(config,key,upload.optimized.data,upload.optimized.contentType,AbortSignal.timeout(90_000));
            putAcknowledged = true;
            await ref.update({
                key, url:friendlyImageUrl(id), filename:upload.file.name.slice(0,180) || sanitizeImageName(upload.file.name),
                contentType:upload.optimized.contentType, size:upload.optimized.data.length, originalSize:upload.original.length,
                checksum:upload.checksum, provider:'b2', source:'upload', externalUrl:FieldValue.delete(),
                thumbnailKey:FieldValue.delete(), originalKey:FieldValue.delete(), variantKeys:FieldValue.delete(),
                revision:FieldValue.increment(1), updatedAt:FieldValue.serverTimestamp(), replacement:job,
            }, {lastUpdateTime:reservation.writeTime});
        } catch {
            // A timed-out PUT can still arrive at B2. Keep its journal until the recovery window passes.
            if (!putAcknowledged) return pending('Upload could not be confirmed. The original is unchanged. Retry cleanup in 10 minutes.');
            // A lost reply may hide a committed write. Only roll back a key Firestore confirms is still staging.
            const actual = await ref.get();
            const journal = actual.get('replacement') as Journal | undefined;
            if (actual.get('key') === key && journal?.phase === 'cleanup') return complete(actual,journal,ctx);
            if (actual.updateTime && journal?.phase === 'uploading' && journal.key === key && actual.get('key') !== key) {
                try {
                    const cleanup = rollback(key);
                    await ref.update({replacement:cleanup},{lastUpdateTime:actual.updateTime});
                    await finish(await ref.get(),cleanup);
                } catch { return pending('Replacement failed. The original is unchanged; use Retry cleanup to remove the staged upload.'); }
                return Response.json({error:'Replacement failed. The staged upload was removed and the original is unchanged.'},{status:500});
            }
            return pending('Replacement could not be confirmed. Refresh and use Retry cleanup if shown.');
        }
        const current = await ref.get();
        const journal = current.get('replacement') as Journal | undefined;
        if (current.get('key') !== key || journal?.phase !== 'cleanup') return pending('Replacement status changed. Refresh to check the current image.');
        return complete(current,journal,ctx);
    } catch (error) {
        if (error instanceof ImageUploadError) return Response.json({error:error.message},{status:error.status});
        if ([5,9].includes(Number((error as {code?:unknown}).code))) return pending('The image changed during replacement. Refresh and try again.',409);
        console.error('[image-stash] Replacement could not be completed.');
        return pending('Replacement could not be confirmed. Refresh and use Retry cleanup if shown.');
    }
}

export async function PATCH(request: Request, context: RouteContext) {
    try {
        const ctx = await getAdminContext(request);
        if (!ctx) return unauthorized();
        if (!canDeleteFromStash(ctx)) return forbidden('gallery.manage');
        const {id} = await context.params;
        if (!isAssetId(id)) return Response.json({error:'Invalid image asset id.'},{status:400});
        const ref = getAdminFirestore().collection('image_assets').doc(id);
        let snap = await ref.get();
        if (!snap.updateTime) return Response.json({error:'Image not found.'},{status:404});
        let job = snap.get('replacement') as Journal | undefined;
        if (!job) return Response.json({ok:true,message:'No replacement cleanup is pending.'});
        if (job.phase === 'uploading') {
            // Leave time for the bounded PUT and any outstanding provider request to settle.
            if (Date.now() - job.startedAt < 10 * 60_000) return pending('Upload may still be running. If interrupted, retry cleanup in 10 minutes.',409);
            job = rollback(job.key);
            await ref.update({replacement:job},{lastUpdateTime:snap.updateTime});
            snap = await ref.get();
        }
        return complete(snap,job,ctx);
    } catch { return pending('Replacement cleanup could not be confirmed. Refresh and retry.'); }
}
