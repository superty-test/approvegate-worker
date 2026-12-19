/**
 * ApproveGate — Cloudflare Workers 1-Tap Human-in-the-Loop Approval MCP Bridge
 * ----------------------------------------------------------------------------
 * Zero-dependency MCP server + mobile 1-tap approval card + HMAC-SHA256 audit log.
 * Built for AI agents pausing before Publish / Payment / Email / DB writes
 * and for human-oversight audit logging aligned with South Korea's AI Basic Act.
 */

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), { status, headers: JSON_HEADERS });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isAuthorized(request, env) {
  if (!env.API_BEARER_TOKEN) return false;
  const auth = request.headers.get('authorization') || '';
  return auth === `Bearer ${env.API_BEARER_TOKEN}`;
}

async function hmacSha256(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret || 'dev-ephemeral-signing-key'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sendTelegramApprovalCard(env, approval, approveUrl) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const riskBadge = approval.risk === 'HIGH' ? '🔴 HIGH' : approval.risk === 'MEDIUM' ? '🟡 MEDIUM' : '🟢 LOW';
  const text = [
    `🛡️ *ApproveGate 승인 요청* (${riskBadge})`,
    `*작업:* ${approval.action}`,
    `*요약:* ${approval.summary}`,
    `*에이전트:* ${approval.agent}`,
    approval.amount ? `*금액/영향:* ${approval.amount}` : '',
    `ID: \`${approval.id}\``,
  ].filter(Boolean).join('\n');

  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[{ text: '📱 1탭 승인 / 거절 카드 열기', url: approveUrl }]],
      },
    }),
  });
  return res.ok;
}

async function createApproval(env, origin, body) {
  const id = 'apg_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const createdAt = new Date().toISOString();
  const record = {
    id,
    status: 'PENDING',
    action: String(body.action || 'unspecified_action').slice(0, 120),
    summary: String(body.summary || '').slice(0, 1000),
    agent: String(body.agent || 'ai-agent').slice(0, 80),
    risk: ['LOW', 'MEDIUM', 'HIGH'].includes(String(body.risk || '').toUpperCase())
      ? String(body.risk).toUpperCase()
      : 'MEDIUM',
    amount: body.amount ? String(body.amount).slice(0, 80) : null,
    payloadHash: await hmacSha256(env.SIGNING_SECRET, JSON.stringify(body.payload || {})),
    createdAt,
    decidedAt: null,
    decisionNote: null,
    auditSignature: null,
  };
  record.auditSignature = await hmacSha256(
    env.SIGNING_SECRET,
    `${record.id}|${record.status}|${record.action}|${record.payloadHash}|${record.createdAt}`,
  );

  await env.APPROVAL_KV.put(`req:${id}`, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 30 });
  const indexRaw = await env.APPROVAL_KV.get('audit:index');
  const index = indexRaw ? JSON.parse(indexRaw) : [];
  index.unshift(id);
  await env.APPROVAL_KV.put('audit:index', JSON.stringify(index.slice(0, 200)));

  const approveUrl = `${origin}/approve/${id}`;
  const telegramSent = await sendTelegramApprovalCard(env, record, approveUrl).catch(() => false);
  return { ...record, approveUrl, telegramSent };
}

function renderApprovalHtml(record) {
  const statusColor = record.status === 'APPROVED' ? '#34d399' : record.status === 'REJECTED' ? '#fb7185' : '#fbbf24';
  const decided = record.status !== 'PENDING';
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ApproveGate — ${escapeHtml(record.id)}</title>
<style>
  body { margin:0; font-family:'Malgun Gothic','Segoe UI',sans-serif; background:#090f1d; color:#f1f5f9; display:grid; place-items:center; min-height:100vh; padding:16px; }
  .card { width:100%; max-width:440px; background:#111c33; border:1px solid #243558; border-radius:18px; padding:22px; box-shadow:0 20px 50px rgba(0,0,0,.45); }
  .top { display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; }
  .brand { font-weight:900; font-size:15px; color:#22d3ee; letter-spacing:.03em; }
  .badge { font-size:11px; font-weight:800; padding:4px 10px; border-radius:999px; border:1px solid ${statusColor}; color:${statusColor}; }
  h1 { font-size:19px; margin:0 0 10px; }
  .meta { font-size:13px; color:#cbd5e1; background:#0a1224; border:1px solid #1e2d4a; border-radius:12px; padding:12px; line-height:1.6; }
  .hash { font-size:11px; color:#64748b; word-break:break-all; margin-top:10px; font-family:monospace; }
  textarea { width:100%; box-sizing:border-box; margin-top:12px; background:#0a1224; color:#f1f5f9; border:1px solid #243558; border-radius:10px; padding:10px; font-size:13px; }
  .btns { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:14px; }
  button { border:0; border-radius:12px; padding:13px; font-size:15px; font-weight:900; cursor:pointer; }
  .ok { background:#10b981; color:#042419; }
  .no { background:#f43f5e; color:#fff; }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <span class="brand">🛡️ APPROVEGATE</span>
      <span class="badge">${escapeHtml(record.status)}</span>
    </div>
    <h1>${escapeHtml(record.action)}</h1>
    <div class="meta">
      <div><strong>요약:</strong> ${escapeHtml(record.summary)}</div>
      <div><strong>요청 에이전트:</strong> ${escapeHtml(record.agent)}</div>
      <div><strong>위험도:</strong> ${escapeHtml(record.risk)}${record.amount ? ` · ${escapeHtml(record.amount)}` : ''}</div>
      <div><strong>요청 시각:</strong> ${escapeHtml(record.createdAt)}</div>
      ${decided ? `<div><strong>결정 시각:</strong> ${escapeHtml(record.decidedAt)}</div><div><strong>메모:</strong> ${escapeHtml(record.decisionNote || '-')}</div>` : ''}
    </div>
    <div class="hash">HMAC-SHA256: ${escapeHtml(record.auditSignature)}</div>
    ${decided ? '' : `
    <form method="POST" action="/api/approvals/${escapeHtml(record.id)}/decide">
      <textarea name="note" rows="2" placeholder="검토 메모 (선택)"></textarea>
      <div class="btns">
        <button class="ok" type="submit" name="decision" value="APPROVED">✓ 승인</button>
        <button class="no" type="submit" name="decision" value="REJECTED">✕ 거절</button>
      </div>
    </form>`}
  </div>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/health') {
      return json({ ok: true, service: 'approvegate-worker', time: new Date().toISOString() });
    }

    // Mobile 1-tap approval UI card
    const approvePageMatch = pathname.match(/^\/approve\/([a-zA-Z0-9_]+)$/);
    if (approvePageMatch && request.method === 'GET') {
      const raw = await env.APPROVAL_KV.get(`req:${approvePageMatch[1]}`);
      if (!raw) return new Response('Approval request not found.', { status: 404 });
      return new Response(renderApprovalHtml(JSON.parse(raw)), {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }

    // Human decision endpoint (supports HTML form POST or JSON POST)
    const decideMatch = pathname.match(/^\/api\/approvals\/([a-zA-Z0-9_]+)\/decide$/);
    if (decideMatch && request.method === 'POST') {
      const id = decideMatch[1];
      const raw = await env.APPROVAL_KV.get(`req:${id}`);
      if (!raw) return json({ error: 'Not found' }, 404);
      const record = JSON.parse(raw);

      let decision = '';
      let note = '';
      const ct = request.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const body = await request.json();
        decision = String(body.decision || '').toUpperCase();
        note = String(body.note || '').slice(0, 300);
      } else {
        const form = await request.formData();
        decision = String(form.get('decision') || '').toUpperCase();
        note = String(form.get('note') || '').slice(0, 300);
      }

      if (!['APPROVED', 'REJECTED'].includes(decision)) {
        return json({ error: 'Decision must be APPROVED or REJECTED.' }, 400);
      }

      record.status = decision;
      record.decidedAt = new Date().toISOString();
      record.decisionNote = note;
      record.auditSignature = await hmacSha256(
        env.SIGNING_SECRET,
        `${record.id}|${record.status}|${record.action}|${record.payloadHash}|${record.decidedAt}|${record.decisionNote}`,
      );
      await env.APPROVAL_KV.put(`req:${id}`, JSON.stringify(record), { expirationTtl: 60 * 60 * 24 * 180 });

      if (ct.includes('application/json')) return json(record);
      return Response.redirect(`${url.origin}/approve/${id}`, 303);
    }

    // All agent/audit APIs require Bearer token
    if (!isAuthorized(request, env)) {
      return json({ error: 'Unauthorized. Set Authorization: Bearer <API_BEARER_TOKEN>.' }, 401);
    }

    if (pathname === '/api/approvals' && request.method === 'POST') {
      const body = await request.json();
      const created = await createApproval(env, url.origin, body);
      return json(created, 201);
    }

    const getMatch = pathname.match(/^\/api\/approvals\/([a-zA-Z0-9_]+)$/);
    if (getMatch && request.method === 'GET') {
      const raw = await env.APPROVAL_KV.get(`req:${getMatch[1]}`);
      if (!raw) return json({ error: 'Not found' }, 404);
      return json(JSON.parse(raw));
    }

    if (pathname === '/api/audit-log' && request.method === 'GET') {
      const indexRaw = await env.APPROVAL_KV.get('audit:index');
      const ids = indexRaw ? JSON.parse(indexRaw) : [];
      const records = [];
      for (const id of ids.slice(0, 50)) {
        const item = await env.APPROVAL_KV.get(`req:${id}`);
        if (item) records.push(JSON.parse(item));
      }
      return json({ exportedAt: new Date().toISOString(), count: records.length, records });
    }

    // Minimal MCP JSON-RPC 2.0 endpoint
    if (pathname === '/mcp' && request.method === 'POST') {
      const rpc = await request.json();
      if (rpc.method === 'tools/list') {
        return json({
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: {
            tools: [
              {
                name: 'request_human_approval',
                description: 'Pauses a high-risk AI action (publish, payment, email, DB write) until a human approves via 1-tap card.',
                inputSchema: {
                  type: 'object',
                  properties: {
                    action: { type: 'string' },
                    summary: { type: 'string' },
                    agent: { type: 'string' },
                    risk: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
                    amount: { type: 'string' },
                  },
                  required: ['action', 'summary'],
                },
              },
              {
                name: 'check_approval_status',
                description: 'Checks whether a pending ApproveGate request was APPROVED, REJECTED, or still PENDING.',
                inputSchema: {
                  type: 'object',
                  properties: { id: { type: 'string' } },
                  required: ['id'],
                },
              },
            ],
          },
        });
      }

      if (rpc.method === 'tools/call') {
        const { name, arguments: args = {} } = rpc.params || {};
        if (name === 'request_human_approval') {
          const created = await createApproval(env, url.origin, args);
          return json({ jsonrpc: '2.0', id: rpc.id ?? null, result: { content: [{ type: 'text', text: JSON.stringify(created) }] } });
        }
        if (name === 'check_approval_status') {
          const raw = await env.APPROVAL_KV.get(`req:${args.id}`);
          const result = raw ? JSON.parse(raw) : { error: 'Not found' };
          return json({ jsonrpc: '2.0', id: rpc.id ?? null, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
        }
      }
      return json({ jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: 'Method not found' } }, 404);
    }

    return json({ error: 'Route not found' }, 404);
  },
};
