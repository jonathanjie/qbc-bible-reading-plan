// Makes the key pair for daily reminders. Run once: node tools/vapid.mjs   Keep VAPID_PRIVATE secret.
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url');
const { d } = await crypto.subtle.exportKey('jwk', k.privateKey);
console.log(`VAPID_PUBLIC=${pub}\nVAPID_PRIVATE=${d}\nCRON_SECRET=${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`);
