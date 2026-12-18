import {getAdminContext,hasPermission,forbidden,unauthorized,logServerActivity} from "@/lib/serverAuthz";
import {getAdminFirestore} from "@/lib/firebaseAdmin";
import {Timestamp} from "firebase-admin/firestore";

export async function POST(request:Request) {
    const ctx=await getAdminContext(request);
    if (!ctx) return unauthorized();
    if (!hasPermission(ctx,"events.manage") && !hasPermission(ctx,"forms.manage") && !hasPermission(ctx,"forms.approve")) return forbidden("forms.manage");
    const {formId,ids,status}=await request.json().catch(()=>null) ?? {};
    if (typeof formId!=="string" || !/^[\w-]{1,80}$/.test(formId) || !Array.isArray(ids) || !ids.length || ids.length>100 ||
        ids.some(id=>typeof id!=="string" || !/^[\w-]{1,240}$/.test(id)) || !["approved","rejected","pending"].includes(status)) {
        return Response.json({error:"Select 1–100 responses and a valid decision."},{status:400});
    }
    const db=getAdminFirestore();
    const ok=await db.runTransaction(async tx=>{
        const rows=await tx.getAll(...ids.map(id=>db.collection("form_submissions").doc(id)));
        if (rows.some(row=>row.data()?.formId!==formId)) return false;
        for (const row of rows) tx.update(row.ref,{reviewStatus:status,reviewedBy:ctx.uid,reviewedAt:Timestamp.now()});
        return true;
    });
    if (!ok) return Response.json({error:"The selection changed. Refresh and try again."},{status:409});
    await logServerActivity(ctx.uid,ctx.name,"form.review",{formId,ids,status});
    return Response.json({ok:true});
}
