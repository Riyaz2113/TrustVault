import {serve} from '../services/service.js';

export default async function workspace(req, res, db, options) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({error: 'Use POST.'});
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    return res.status(415).json({error: 'JSON required.'});
  }

  let size = 0;
  const chunks = [];
  for await (const part of req) {
    size += part.length;
    if (size > 6200000) return res.status(413).json({error: 'File too large.'});
    chunks.push(part);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return res.status(400).json({error: 'Invalid JSON.'});
  }
  return serve({method: req.method, headers: req.headers, body}, res, db, options);
}
