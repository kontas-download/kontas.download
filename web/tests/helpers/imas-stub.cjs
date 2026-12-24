// A local stand-in for VMI i.MAS built from the specification v2.2: HTTPS that demands a client certificate, a WSDL with an imported
// schema, MTOM upload, asynchronous checking of files and registers. The namespace is invented: the program must take it from the WSDL.
const crypto = require('node:crypto');
const https = require('node:https');

const der = (tag, ...parts) => { const b = Buffer.concat(parts), n = b.length; return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), b]); };
const name = cn => der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from([0x55, 4, 3])), der(0x0c, Buffer.from(cn)))));
const time = d => der(0x18, Buffer.from(d.toISOString().replace(/[-:T]|\.\d+/g, '')));
const RSA = Buffer.from('300d06092a864886f70d01010b0500', 'hex');
const ca = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
/** An X.509 certificate for a public key, signed by the test authority. */
function issue(publicKey, cn, { from = Date.now() - 86_400_000, to = Date.now() + 90 * 86_400_000, authority = false, dns } = {}) {
  const ext = [];
  if (authority) ext.push(der(0x30, der(0x06, Buffer.from([0x55, 0x1d, 0x13])), der(0x01, Buffer.from([255])), der(0x04, der(0x30, der(0x01, Buffer.from([255]))))));
  if (dns) ext.push(der(0x30, der(0x06, Buffer.from([0x55, 0x1d, 0x11])), der(0x04, der(0x30, der(0x82, Buffer.from(dns))))));
  const tbs = der(0x30, der(0xa0, der(2, Buffer.from([2]))), der(2, Buffer.concat([Buffer.from([1]), crypto.randomBytes(8)])), RSA, name('Test CA'), der(0x30, time(new Date(from)), time(new Date(to))), name(cn), publicKey.export({ type: 'spki', format: 'der' }), ...(ext.length ? [der(0xa3, der(0x30, ...ext))] : []));
  return der(0x30, tbs, RSA, der(3, Buffer.from([0]), crypto.sign('sha256', tbs, ca.privateKey)));
}
const pem = d => `-----BEGIN CERTIFICATE-----\n${d.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
const caPem = pem(issue(ca.publicKey, 'Test CA', { authority: true }));

const NS = 'urn:test:isaf:uploader', METHODS = ['Upload', 'CheckState', 'GetRegistryNumbers', 'GetRegistryNumbersByTaxPayer', 'GetRegistryStatus', 'SubmitRegistry'];
const WSDL = `<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" targetNamespace="urn:test:wsdl"><wsdl:types><xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:import namespace="${NS}" schemaLocation="http://internal.host:8080/isaf-uploader/services/uploader?xsd=1&amp;v=2"/><xsd:import namespace="x" schemaLocation="http://evil.example/other.xsd"/></xsd:schema></wsdl:types><wsdl:binding name="b" type="x"><soap:binding transport="http://schemas.xmlsoap.org/soap/http"/>${METHODS.map(m => `<wsdl:operation name="${m}"><soap:operation soapAction="urn:${m}" style="document"/></wsdl:operation>`).join('')}</wsdl:binding></wsdl:definitions>`;
const XSD = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" elementFormDefault="qualified" targetNamespace="${NS}">${METHODS.map(m => `<xs:element name="${m}Request" type="t"/>`).join('')}</xs:schema>`;

/** state: files (uploads), registers, calls; hooks: `on[method]` may return an answer or 'drop' to break the connection. */
async function startImas() {
  const serverKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const state = { files: [], registers: [], calls: [], on: {}, clients: new Set(), wsdl: WSDL };
  const field = (xml, k) => new RegExp(`<u?i:${k}>([^<]*)<`).exec(xml)?.[1];
  const register = r => `<n:registry><n:registryNumber>${r.number}</n:registryNumber><n:SelectionStartDate>${r.start}</n:SelectionStartDate><n:SelectionEndDate>${r.end}</n:SelectionEndDate><n:registryType>${r.type}</n:registryType><n:cancelled>${r.cancelled ?? false}</n:cancelled><n:registryStatus>${r.status}</n:registryStatus></n:registry>`;
  const errors = list => list?.length ? `<n:errors>${list.map(e => `<n:error><n:severity>${e.severity || 'ERROR'}</n:severity><n:systemCode>${e.code}</n:systemCode><n:detail>vieta</n:detail><n:errorCode>${e.no}</n:errorCode><n:descriptions><n:description locale="en">English</n:description><n:description locale="lt">${e.text}</n:description></n:descriptions></n:error>`).join('')}</n:errors>` : '';
  const ok = inner => `<n:operationStatus>SUCCESS</n:operationStatus>${inner}`;
  const answers = {
    Upload(xml, file) { const f = { tracking: 'T-' + (state.files.length + 1), request: field(xml, 'requestNumber'), content: file, state: 'UPLOADED' }; state.files.push(f); return ok(`<n:trackingNumber>${f.tracking}</n:trackingNumber>`); },
    CheckState(xml) { const f = state.files.find(x => x.tracking === field(xml, 'trackingNumber') || x.request === field(xml, 'requestNumber')); return f ? ok(`<n:state>${f.state}</n:state>${errors(f.errors)}`) : `<n:operationStatus>ERROR</n:operationStatus>${errors([{ no: '10000', code: 'SYSTEM_ERROR', text: 'Nerasta' }])}`; },
    GetRegistryNumbersByTaxPayer: xml => ok(`<n:RegistrationNumber>${field(xml, 'RegistrationNumber')}</n:RegistrationNumber><n:registryList>${state.registers.map(register).join('')}</n:registryList>`),
    GetRegistryNumbers: () => ok(`<n:registryList>${state.registers.map(register).join('')}</n:registryList>`),
    GetRegistryStatus(xml) { const r = state.registers.find(x => x.number === field(xml, 'registryNumber')); return ok(`<n:registryNumber>${r.number}</n:registryNumber><n:registryStatus>${r.status}</n:registryStatus><n:partList>${(r.parts || []).map(p => `<n:part><n:PartNumber>1</n:PartNumber><n:trackingNumber>${p.tracking}</n:trackingNumber><n:cancelled>false</n:cancelled><n:RegistryPartSource>${p.source || 'SERVICE_FILE'}</n:RegistryPartSource></n:part>`).join('')}</n:partList>${errors(r.errors)}`); },
    SubmitRegistry(xml) { const r = state.registers.find(x => x.number === field(xml, 'registryNumber')); r.status = 'SUBMITTED'; return ok(`<n:registryNumber>${r.number}</n:registryNumber><n:registryStatus>SUBMITTED</n:registryStatus>`); },
  };
  const server = https.createServer({ key: serverKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem(issue(serverKeys.publicKey, 'localhost', { dns: 'localhost' })), ca: caPem, requestCert: true, rejectUnauthorized: true }, (req, res) => {
    const parts = [];
    req.on('data', p => parts.push(p));
    req.on('end', () => {
      state.clients.add(req.socket.getPeerCertificate().subject?.CN);
      if (req.method === 'GET') { state.calls.push('GET ' + req.url); return res.end(req.url.includes('xsd=1') ? XSD : state.wsdl); }
      const raw = Buffer.concat(parts);
      let xml = raw.toString('utf8'), file = null;
      const type = req.headers['content-type'];
      if (type.startsWith('multipart/related')) {
        const boundary = /boundary="([^"]+)"/.exec(type)[1], start = /start="<([^>]+)>"/.exec(type)[1];
        const sections = raw.toString('latin1').split('--' + boundary).slice(1, -1).map(s => { const at = s.indexOf('\r\n\r\n'); return { head: s.slice(0, at), body: Buffer.from(s.slice(at + 4, -2), 'latin1') }; });
        xml = sections.find(s => s.head.includes(`<${start}>`)).body.toString('utf8');
        const cid = /<i:data><xop:Include xmlns:xop="http:\/\/www\.w3\.org\/2004\/08\/xop\/include" href="cid:([^"]+)"/.exec(xml)[1];
        file = sections.find(s => s.head.includes(`<${cid}>`)).body.toString('utf8');
      }
      const method = /<i:(\w+)Request xmlns:i="urn:test:isaf:uploader">/.exec(xml)?.[1];
      state.calls.push(method);
      if (!method || req.headers.soapaction !== `"urn:${method}"`) { res.statusCode = 500; return res.end('<s:Envelope xmlns:s="x"><s:Body><s:Fault><faultstring>Bad request</faultstring></s:Fault></s:Body></s:Envelope>'); }
      const special = state.on[method]?.(xml, file, () => answers[method](xml, file));
      if (special === 'drop') return req.socket.destroy();
      res.setHeader('Content-Type', 'text/xml; charset=utf-8');
      res.end(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><n:${method}Response xmlns:n="${NS}">${special ?? answers[method](xml, file)}</n:${method}Response></s:Body></s:Envelope>`);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  // The program calls the addresses of VMI; here they lead to the stand-in, with the test authority trusted.
  const real = https.request;
  https.request = (url, options, done) => {
    const at = new URL(url);
    if (!at.hostname.endsWith('.vmi.lt')) throw new Error('unexpected host ' + at.hostname);
    state.host = at.host;
    return real(`https://localhost:${server.address().port}${at.pathname}${at.search}`, { ...options, ca: caPem, lookup: (h, o, cb) => o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4) }, done);
  };
  return { state, stop: () => { https.request = real; server.closeAllConnections(); server.close(); } };
}
module.exports = { startImas, issue, pem, errorsAnswer: (no, code, text) => `<n:operationStatus>ERROR</n:operationStatus><n:error><n:severity>ERROR</n:severity><n:systemCode>${code}</n:systemCode><n:errorCode>${no}</n:errorCode><n:descriptions><n:description locale="lt">${text}</n:description></n:descriptions></n:error>` };
