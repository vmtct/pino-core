// PAP-2702: source-only authenticated custody transport. Creating an object
// does not listen, dispatch a workflow, admit credentials, or grant authority.
import { KeyObject, X509Certificate, verify } from 'node:crypto';
import { createServer, request as httpsRequest } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { canonicalJson, check, digest, exactKeys, hashBytes, hashCanonical, same } from './core-cd-v2-canonical.mjs';
import { runM4cProtectedHost } from './core-cd-v2-m4c-protected-runner.mjs';

const PATH='/v1/m4c/custody', REQUEST_LIMIT=1024*1024, RESPONSE_LIMIT=32*1024;
const TIMEOUT=20000, PHASES=[null,'predecessor','distractor','candidate'];
const publicKeyDigest=k=>{
  check(k instanceof KeyObject&&k.type==='public'&&k.asymmetricKeyType==='ed25519','M4C_LINK_SIGNER_KEY');
  return hashBytes(k.export({type:'spki',format:'der'}));
};
function config({admission,trustedAdmissionSha256,link,trustedLinkSha256,custodyPublicKey,tls,role}){
  const a=structuredClone(admission), p=structuredClone(link);
  exactKeys(a,['manifest','bootstrapReceipt','authority','claimStoreIdentitySha256'],'M4C_LINK_ADMISSION_SHAPE');
  exactKeys(p,['kind','admissionSha256','controlSha','operationId','signerPublicKeySha256','clientCertificateSha256','serverCertificateSha256','endpoint'],'M4C_LINK_SHAPE');
  check(digest(trustedAdmissionSha256)&&hashCanonical(a)===trustedAdmissionSha256&&
    digest(trustedLinkSha256)&&hashCanonical(p)===trustedLinkSha256&&
    p.kind==='PINO_CDV2_M4C_CUSTODY_LINK_V1'&&p.admissionSha256===trustedAdmissionSha256&&
    p.controlSha===a.authority.controlSha&&p.operationId===a.authority.operationId&&
    hashCanonical(a.manifest)===a.authority.manifestSha256&&a.manifest.operationId===p.operationId&&
    digest(a.claimStoreIdentitySha256)&&p.signerPublicKeySha256===publicKeyDigest(custodyPublicKey)&&
    digest(p.clientCertificateSha256)&&digest(p.serverCertificateSha256)&&
    p.clientCertificateSha256!==p.serverCertificateSha256,'M4C_LINK_PIN_DRIFT');
  const endpoint=new URL(p.endpoint);
  check(endpoint.protocol==='https:'&&endpoint.href===p.endpoint&&endpoint.pathname===PATH&&
    !endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash&&endpoint.hostname,'M4C_LINK_ENDPOINT');
  exactKeys(tls,['key','cert','ca'],'M4C_LINK_TLS_SHAPE');
  check(tls.key&&tls.cert&&tls.ca&&hashBytes(new X509Certificate(tls.cert).raw)===
    (role==='client'?p.clientCertificateSha256:p.serverCertificateSha256),'M4C_LINK_LOCAL_CERTIFICATE_DRIFT');
  return {a,p,endpoint,custodyPublicKey,tls:{key:tls.key,cert:tls.cert,ca:tls.ca}};
}
function validateRequest(q,{a,p}){
  exactKeys(q,['operationId','manifestSha256','intentSha256','target','claimStore','claimStoreIdentitySha256','phase','intent','observation'],'M4C_LINK_REQUEST_SHAPE');
  check(q.operationId===p.operationId&&q.manifestSha256===a.authority.manifestSha256&&
    same(q.target,a.manifest.target)&&q.claimStore===a.authority.claimStore&&
    q.claimStoreIdentitySha256===a.claimStoreIdentitySha256&&PHASES.includes(q.phase),'M4C_LINK_REQUEST_DRIFT');
  check(q.phase===null?q.intent===null&&q.intentSha256===null&&q.observation===null:
    digest(q.intentSha256)&&hashCanonical(q.intent)===q.intentSha256&&q.observation!==null,
    'M4C_LINK_REQUEST_INTENT');
}
function encode(value,limit){
  const bytes=Buffer.from(canonicalJson(value));
  check(bytes.length>0&&bytes.length<=limit,'M4C_LINK_BODY_SIZE');
  return bytes;
}
async function readCanonical(stream,limit){
  check(stream.headers['content-type']==='application/json'&&!stream.headers['transfer-encoding']&&
    typeof stream.headers['content-length']==='string'&&/^[1-9][0-9]*$/.test(stream.headers['content-length']),
    'M4C_LINK_HEADERS');
  const n=Number(stream.headers['content-length']);
  check(Number.isSafeInteger(n)&&n<=limit,'M4C_LINK_BODY_SIZE');
  const parts=[];let total=0;
  for await(const chunk of stream){
    const b=Buffer.from(chunk);total+=b.length;
    check(total<=n&&total<=limit,'M4C_LINK_BODY_SIZE');parts.push(b);
  }
  check(total===n,'M4C_LINK_BODY_TRUNCATED');
  const bytes=Buffer.concat(parts,total),value=JSON.parse(bytes.toString('utf8'));
  check(bytes.equals(encode(value,limit)),'M4C_LINK_NONCANONICAL_BODY');
  return value;
}
function validateEnvelope(r,q,k){
  exactKeys(r,['kind','claimStoreIdentitySha256','evidence','signature'],'M4C_LINK_ENVELOPE');
  const {signature,...payload}=r;
  check(payload.kind==='PINO_CDV2_M4C_SIGNED_CUSTODY_V1'&&
    payload.claimStoreIdentitySha256===q.claimStoreIdentitySha256&&
    payload.evidence?.operationId===q.operationId&&payload.evidence?.manifestSha256===q.manifestSha256&&
    payload.evidence?.intentSha256===q.intentSha256&&payload.evidence?.claimStore===q.claimStore&&
    typeof signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(signature),'M4C_LINK_ENVELOPE_DRIFT');
  const sig=Buffer.from(signature,'base64url');
  check(sig.toString('base64url')===signature&&verify(null,Buffer.from(canonicalJson(payload)),k,sig),'M4C_LINK_SIGNATURE');
}
const headers=b=>({'Content-Type':'application/json','Content-Length':String(b.length),'Cache-Control':'no-store','Connection':'close'});
// The custodian calls this on its independently admitted host. No implicit
// listen(), private-key discovery, or generic RPC. Real signer checks its
// independent state and durably reserves each phase before returning a signature.
export function createM4cCustodyHttpsServer({signer,...options}){
  check(typeof signer?.issue==='function','M4C_LINK_SIGNER_REQUIRED');
  const c=config({...options,custodyPublicKey:signer.publicKey,role:'server'});
  const server=createServer({...c.tls,minVersion:'TLSv1.3',requestCert:true,rejectUnauthorized:true,
    handshakeTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
    try{
      const peer=req.socket.getPeerCertificate();
      check(req.socket.authorized&&Buffer.isBuffer(peer?.raw)&&hashBytes(peer.raw)===c.p.clientCertificateSha256,
        'M4C_LINK_CLIENT_NOT_ADMITTED');
      check(req.method==='POST'&&req.url===PATH,'M4C_LINK_ROUTE');
      const q=await readCanonical(req,REQUEST_LIMIT);
      validateRequest(q,c);
      const r=await signer.issue(q);
      validateEnvelope(r,q,c.custodyPublicKey);
      const b=encode(r,RESPONSE_LIMIT);res.writeHead(200,headers(b));res.end(b);
    }catch{
      // Never echo arbitrary request, signer errors, credential IDs or provider
      // responses. A client must stop and reconcile any failed/unknown attempt.
      if(!res.headersSent&&!res.destroyed){
        const b=Buffer.from('{"error":"M4C_CUSTODY_HOLD"}');
        res.writeHead(409,headers(b));res.end(b);
      }else res.destroy();
    }
  });
  server.requestTimeout=TIMEOUT;server.headersTimeout=10000;server.keepAliveTimeout=1000;
  return server;
}
// Exact endpoint and both TLS peers pinned, no redirects, no fallback, one
// ordered send per phase. A timeout/refusal/invalid response permanently
// stops this client instance; the signer journal also survives client restart.
export function createM4cCustodyHttpsClient(options){
  const c=config({...options,role:'client'});
  let cursor=0,stopped=false,inFlight=false;
  return async function readSignedCustody(request){
    check(!stopped,'M4C_LINK_STOPPED');
    try{
      check(!inFlight&&cursor<PHASES.length&&request?.phase===PHASES[cursor],'M4C_LINK_PHASE_ORDER');
      inFlight=true;
      const q=structuredClone(request);validateRequest(q,c);
      const body=encode(q,REQUEST_LIMIT);cursor++;
      const r=await new Promise((resolve,reject)=>{
        const req=httpsRequest(c.endpoint,{...c.tls,minVersion:'TLSv1.3',rejectUnauthorized:true,agent:false,
          method:'POST',headers:headers(body),maxHeaderSize:8192,signal:AbortSignal.timeout(TIMEOUT),
          checkServerIdentity(host,cert){
            const normal=checkServerIdentity(host,cert);
            return normal||(!Buffer.isBuffer(cert.raw)||hashBytes(cert.raw)!==c.p.serverCertificateSha256?
              Error('M4C_LINK_SERVER_NOT_ADMITTED'):undefined);
          }
        },async res=>{
          try{
            check(res.statusCode===200,'M4C_LINK_CUSTODY_HOLD');
            resolve(await readCanonical(res,RESPONSE_LIMIT));
          }catch(e){res.destroy();reject(e);}
        });
        req.on('error',reject);req.end(body);
      });
      check(!stopped,'M4C_LINK_STOPPED');
      validateEnvelope(r,q,c.custodyPublicKey);
      return r;
    }catch{stopped=true;throw Error('M4C_LINK_STOP_RECONCILE_ONLY');}
    finally{inFlight=false;}
  };
}
export function runM4cProtectedHostWithCustodyTransport({host,link,trustedLinkSha256,tls}){
  check(!Object.hasOwn(host,'readSignedCustody'),'M4C_LINK_NO_CALLBACK_FALLBACK');
  const {admission,trustedAdmissionSha256,custodyPublicKey}=host;
  const readSignedCustody=createM4cCustodyHttpsClient({admission,trustedAdmissionSha256,custodyPublicKey,link,trustedLinkSha256,tls});
  return runM4cProtectedHost({...host,readSignedCustody});
}
