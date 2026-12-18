import { POST as changeAccess } from '../role/route';

// Revocation removes staff access, never the person's unrelated student data.
export async function DELETE(request: Request) {
    const uid = new URL(request.url).searchParams.get('uid');
    return changeAccess(new Request(request.url, {method:'POST', headers:request.headers,body:JSON.stringify({action:'revoke',uid})}));
}
