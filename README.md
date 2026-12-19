# ApproveGate — 1-Tap Human Approval MCP Bridge (Cloudflare Workers)

AI 비서가 **외부 게시(`Publish`) · 결제 · 이메일 발송 · DB 수정** 직전에 멈췄을 때, **모바일 1탭 승인/거절 카드**와 **HMAC-SHA256 위변조 방지 감사 로그**를 제공하는 초경량 MCP 브릿지입니다.

- **배포 비용:** Cloudflare Workers 무료 플랜 **`0원 (\$0)`**
- **인터랙티브 체험 데모:** [demo.html](file:///d:/Money/projects/approvegate-worker/demo.html) (100% 오프라인 작동)
- **수익화 모델:**
  1. Gumroad / GitHub 셀프호스팅 팩 (`\$39~\$79`, 약 `5.5만~11만 원`)
  2. 소규모 팀 SaaS 구독 (`월 \$19~\$49`, 약 `2.7만~6.9만 원`)
  3. 크몽·Fiverr n8n 구축 외주 시 **"AI 기본법 대비 인간 승인 게이트 탑재"** 업셀 옵션

## 엔드포인트 요약
- `POST /mcp` — MCP JSON-RPC 2.0 (`request_human_approval`, `check_approval_status`)
- `POST /api/approvals` — 승인 요청 생성 + 선택적 Telegram 인라인 버튼 발송
- `GET /api/approvals/:id` — AI 에이전트 상태 폴링
- `GET /approve/:id` — 모바일 친화적 1탭 `[승인]` / `[거절]` HTML 카드
- `POST /api/approvals/:id/decide` — 결정 기록 + HMAC-SHA256 서명 갱신
- `GET /api/audit-log` — 최근 50건 감사 로그 JSON 내보내기

## 배포 방법 (기존 Cloudflare 계정 활용)
1. Cloudflare Dashboard → **KV** → `APPROVAL_KV` 네임스페이스 생성 후 `wrangler.toml`에 ID 입력.
2. **Workers**에 `src/index.js` 배포.
3. 시크릿 등록: `API_BEARER_TOKEN`, `SIGNING_SECRET` *(선택: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`)*.
