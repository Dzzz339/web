import crypto from 'crypto';
import fs from 'fs';
import { pool } from '../config/db.js';

let cachedToken = {
  accessToken: null,
  expiresAt: 0,
  projectId: null,
};

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function loadServiceAccount() {
  let raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '';
  if (!raw && process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    try {
      raw = fs.readFileSync(process.env.FIREBASE_SERVICE_ACCOUNT_PATH, 'utf8');
    } catch {
      return null;
    }
  }
  raw = String(raw || '').trim();
  if (!raw) return null;

  try {
    const jsonStr = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr);
    if (!parsed || !parsed.project_id || !parsed.client_email || !parsed.private_key) {
      return null;
    }
    parsed.private_key = String(parsed.private_key).replace(/\\n/g, '\n');
    return parsed;
  } catch (e) {
    console.warn('[FCM] Invalid service account configuration:', e.message);
    return null;
  }
}

export function createSignedJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const unsigned = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  return `${unsigned}.${signature}`;
}

async function getAccessToken(sa) {
  const now = Date.now();
  if (cachedToken.accessToken && cachedToken.projectId === sa.project_id && now < cachedToken.expiresAt - 120000) {
    return cachedToken.accessToken;
  }

  const assertion = createSignedJwt(sa, Math.floor(now / 1000));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OAuth2 token exchange failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!data || !data.access_token) {
    throw new Error('OAuth2 response did not contain access_token');
  }
  const expiresInSec = Number(data.expires_in) || 3600;
  cachedToken = {
    accessToken: data.access_token,
    expiresAt: now + expiresInSec * 1000,
    projectId: sa.project_id,
  };
  return cachedToken.accessToken;
}

export function classifyChannel(title, body, link) {
  const text = `${title || ''} ${body || ''} ${link || ''}`.toLowerCase();
  let category = 'task';
  let channelId = 'stockeasy_tasks';

  if (/chat|сообщен|коммент|💬|\bчат\b/.test(text) || String(link || '').trim() === 'chat') {
    category = 'chat';
    channelId = 'stockeasy_chat';
  } else if (/ship|отгруз|waybill|ттн|🚚/.test(text)) {
    category = 'shipment';
    channelId = 'stockeasy_shipments';
  }

  let taskId = '';
  const linkStr = String(link || '').trim();
  const cardMatch = linkStr.match(/(?:^|[#\/?])card[\/=]([^&#/?]+)/i) || linkStr.match(/taskId=([^&#]+)/i);
  if (cardMatch && cardMatch[1]) {
    try {
      taskId = decodeURIComponent(cardMatch[1]);
    } catch {
      taskId = cardMatch[1];
    }
  } else if (linkStr && linkStr !== 'chat' && !/^https?:\/\//i.test(linkStr) && /^[A-Za-zА-Яа-я0-9_-]{2,32}$/.test(linkStr)) {
    taskId = linkStr;
  }

  return { category, channelId, taskId };
}

export async function registerPushToken(userId, token, platform = 'android', appVersion = null) {
  if (!userId || !token) return;
  await pool.query(
    `INSERT INTO user_push_tokens (user_id, token, platform, app_version, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (token) DO UPDATE
     SET user_id = EXCLUDED.user_id,
         platform = EXCLUDED.platform,
         app_version = EXCLUDED.app_version,
         updated_at = NOW()`,
    [userId, token, platform, appVersion]
  );
}

export async function unregisterPushToken(userId, token = null) {
  if (!userId) return;
  if (token) {
    await pool.query('DELETE FROM user_push_tokens WHERE user_id = $1 AND token = $2', [userId, token]);
  } else {
    await pool.query('DELETE FROM user_push_tokens WHERE user_id = $1', [userId]);
  }
}

export async function sendPushToUser(userId, { title, body, link } = {}) {
  const sa = loadServiceAccount();
  if (!sa) return { skipped: true, reason: 'fcm_not_configured' };
  if (!userId) return { skipped: true, reason: 'missing_user_id' };

  const { rows } = await pool.query('SELECT token FROM user_push_tokens WHERE user_id = $1', [userId]);
  if (!rows.length) return { sent: 0 };

  const accessToken = await getAccessToken(sa);
  const meta = classifyChannel(title, body, link);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;

  let sent = 0;
  for (const row of rows) {
    const token = row.token;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title: String(title || 'Stockeasy'),
              body: String(body || ''),
            },
            data: {
              link: String(link || ''),
              taskId: String(meta.taskId || ''),
              category: meta.category,
            },
            android: {
              priority: 'HIGH',
              notification: {
                channel_id: meta.channelId,
                sound: 'default',
              },
            },
          },
        }),
      });
      if (res.ok) {
        sent++;
      } else {
        const errBody = await res.text().catch(() => '');
        if ((res.status === 404 || res.status === 400) && /UNREGISTERED|INVALID_ARGUMENT/i.test(errBody)) {
          await pool.query('DELETE FROM user_push_tokens WHERE token = $1', [token]).catch(() => {});
        }
      }
    } catch (e) {
      console.warn('[FCM] send failed for token:', e.message);
    }
  }

  return { sent };
}
