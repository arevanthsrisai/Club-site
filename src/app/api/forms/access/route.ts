import { verifyAuthToken } from "@/lib/serverAuth";
import { getAdminContext, hasPermission, forbidden } from "@/lib/serverAuthz";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { accountScope } from "@/lib/accessPolicy";
import {checkRateLimit} from "@/lib/rateLimit";
import { matchesAudience,computeAvailability,toDateOrNull } from "@/lib/forms";

// Restricted questions and allowlists are never part of a publicly readable document.
export async function POST(request: Request) {
    const auth = await verifyAuthToken(request);
    if (!auth) return Response.json({error:"Sign in to access this form."},{status:401});
    const body = await request.json().catch(()=>null);
    if (typeof body?.id !== "string" || !/^[\w-]{1,80}$/.test(body.id)) return Response.json({error:"Invalid form."},{status:400});
    const manage = body.admin === true;
    let editAudience = false;
    if (manage) {
        const ctx = await getAdminContext(request);
        editAudience = ["forms.manage","events.manage","forms.edit"].some(key=>hasPermission(ctx,key));
        if (!editAudience && !["forms.view","forms.export","forms.approve"].some(key=>hasPermission(ctx,key))) return forbidden("forms.manage");
    }
    if (body.term!=null) {
        const rl=await checkRateLimit(auth.uid,"formStudent",{max:20,windowMs:60000,keyPrefix:"formStudent"});
        if(!rl.allowed) return Response.json({error:"Too many searches."},{status:429});
    }
    const db = getAdminFirestore();
    const ref = db.collection("forms").doc(body.id);
    return db.runTransaction(async tx => {
        const form = (await tx.get(ref)).data();
        if (!form || (!manage && form.status !== "published")) return Response.json({error:"Form unavailable."},{status:404});
        const access = (await tx.get(ref.collection("private").doc("access"))).data();
        const fields = form.restricted ? access?.fields : form.fields;
        if (!Array.isArray(fields)) return Response.json({error:"Questions unavailable."},{status:403});
        if (manage) return Response.json({ ...(editAudience ? access : {}), fields, version:form.version ?? 1 });
        if (form.restricted) {
            const admin = (await tx.get(db.collection("admins").doc(auth.uid))).data();
            if (!matchesAudience(access, auth.uid, accountScope(admin) === "admin" ? admin?.role : undefined)) return Response.json({error:"This form is limited to selected accounts."},{status:403});
        }
        if (body.term!=null) {
            const term=typeof body.term==="string"?body.term.trim():"";
            if (term.length<2 || term.length>80 || !fields.some(f=>f.type==="student") ||
                computeAvailability({status:form.status,opensAt:toDateOrNull(form.opensAt)?.toISOString() ?? null,closesAt:toDateOrNull(form.closesAt)?.toISOString() ?? null})!=="open") {
                return Response.json({error:"Student search unavailable."},{status:403});
            }
            const users=db.collection("users");
            const results=new Map<string,{uid:string;displayName:string;rollNo:string}>();
            for(const [field,start] of [["rollNo",term.toUpperCase()],["displayName",term],["displayName",term[0].toUpperCase()+term.slice(1)]]) {
                const snap=await tx.get(users.orderBy(field).startAt(start).endAt(start+"\uf8ff").limit(10));
                for(const doc of snap.docs) results.set(doc.id,{uid:doc.id,displayName:doc.get("displayName") ?? "",rollNo:doc.get("rollNo") ?? ""});
            }
            return Response.json({students:Array.from(results.values()).slice(0,10)});
        }
        const mine = form.allowEditing ? await tx.get(db.collection("form_submissions").where("formId","==",body.id).where("userId","==",auth.uid).limit(20)) : null;
        return Response.json({fields, version:form.version ?? 1, responses:mine?.docs.map(doc=>{
            const row=doc.data();
            return {id:doc.id, answers:row.answers, fields:row.fieldSnapshot ?? access?.legacyFields ?? fields, submittedAt:row.submittedAt?.toDate()?.toISOString()};
        }) ?? []}, {headers:{"Cache-Control":"private, no-store"}});
    });
}