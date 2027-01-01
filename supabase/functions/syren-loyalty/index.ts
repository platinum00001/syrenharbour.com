// Supabase Edge Function: syren-loyalty
// Public website loyalty API. Every private read/write requires a verified email.
const BASE = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PUBLIC = Deno.env.get("SUPABASE_ANON_KEY")!;

const ALLOWED_ORIGINS = [
  /^https:\/\/(www\.)?syrenharbour\.com$/,
  /^https:\/\/platinum00001\.github\.io$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];
const allowed = (origin: string) => ALLOWED_ORIGINS.some((r) => r.test(origin));

class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function codeConfigured() {
  return !!(Deno.env.get("RESEND_API_KEY") && Deno.env.get("RESEND_FROM"));
}

async function rpc(action: string, data: Record<string, unknown> = {}) {
  const r = await fetch(BASE + "/rest/v1/rpc/syren_loyalty_service", {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
    body: JSON.stringify({ p_action: action, p_data: data }),
  });
  const result = await r.json().catch(() => null);
  if (!r.ok) {
    console.error("syren-loyalty database error", r.status, result?.code || "");
    if (result?.code === "23505") throw new HttpError("That email or phone number is already linked to a rewards account. Use Check My Points.", 409);
    if (["22P02", "22003", "23514", "22007", "22008"].includes(result?.code)) throw new HttpError("Please check your details and try again.", 400);
    throw new HttpError("Rewards are temporarily unavailable. Please try again.", 503);
  }
  if (result?.error) throw new HttpError(result.error, result.status || 400);
  return result;
}

function decodeClaims(token: string): any {
  const part = token.split(".")[1];
  if (!part) throw new HttpError("Please sign in again.", 401);
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "=")));
}

async function credentials(req: Request, body: any): Promise<Record<string, unknown>> {
  const custom = req.headers.get("x-loyalty-session");
  if (custom) {
    if (!/^[a-f0-9]{64}$/.test(custom)) throw new HttpError("Please verify your email again.", 401);
    return { token_hash: await sha256(custom) };
  }
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token || token === PUBLIC || token.startsWith("sb_")) throw new HttpError("Please sign in to see your rewards.", 401);
  const r = await fetch(BASE + "/auth/v1/user", { headers: { apikey: PUBLIC, Authorization: "Bearer " + token } });
  if (!r.ok) throw new HttpError("Please sign in to see your rewards.", 401);
  const user = await r.json();
  if (!user?.id || !user.email || !user.email_confirmed_at || user.is_anonymous) {
    throw new HttpError("This sign-in did not provide a verified email address. Please use Email + Phone.", 401);
  }
  // The token has now been verified by Supabase Auth.
  const claims = decodeClaims(token);
  if (claims.sub !== user.id || !claims.session_id) throw new HttpError("Please sign in again.", 401);
  const providers: string[] = (user.identities || []).map((i: any) => i.provider);
  const primary = user.app_metadata?.provider;
  const methods = Array.isArray(claims.amr) ? [...claims.amr].sort((a: any, b: any) => (b.timestamp || 0) - (a.timestamp || 0)) : [];
  const latest = methods[0]?.method;
  let provider = primary === "google" || primary === "facebook" ? primary : "magic_link";
  if (latest === "otp" || latest === "magiclink") provider = "magic_link";
  if (latest === "oauth") {
    const hint = body.provider_hint;
    if ((hint === "google" || hint === "facebook") && providers.includes(hint)) provider = hint;
    else if (!(provider === "google" || provider === "facebook")) {
      provider = providers.find((p) => p === "google" || p === "facebook") || provider;
    }
  }
  if (provider === "magic_link" && body.provider_hint === "email_phone") provider = "email_phone";
  return { identity: { user_id: user.id, session_id: claims.session_id, provider } };
}

function redirectUrl(value: unknown) {
  const fallback = "https://platinum00001.github.io/syrenharbour.com/rewards.html";
  if (typeof value !== "string") return fallback;
  try {
    const u = new URL(value);
    if (!allowed(u.origin)) return fallback;
    if (u.origin === "https://platinum00001.github.io" && u.pathname !== "/syrenharbour.com/rewards.html") return fallback;
    if (u.pathname !== "/rewards.html" && u.origin !== "https://platinum00001.github.io") return fallback;
    return u.origin + u.pathname;
  } catch { return fallback; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  const cors: Record<string, string> = {
    "Access-Control-Allow-Origin": allowed(origin) ? origin : "https://platinum00001.github.io",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-loyalty-session",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (origin && !allowed(origin)) return json({ error: "Origin not allowed." }, 403);

  try {
    const raw = await req.text();
    if (raw.length > 12000) throw new HttpError("Request too large.", 413);
    let body: any;
    try { body = JSON.parse(raw); } catch { throw new HttpError("Invalid JSON."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError("Invalid request.");

    if (body.action === "status") return json({ ok: true, code_configured: codeConfigured(), magic_link: true });

    if (body.action === "start") {
      if (body.website) throw new HttpError("Unable to process this request.");
      const purpose = body.purpose === "signup" ? "signup" : body.purpose === "lookup" ? "lookup" : null;
      if (!purpose) throw new HttpError("Invalid verification request.");
      const identifier = String(body.identifier || "").trim().toLowerCase();
      if (!identifier || identifier.length > 254) throw new HttpError("Enter your email address or phone number.");
      const isEmail = identifier.includes("@");
      const useCode = codeConfigured();

      // Email sign-ups and email lookups use the browser's Supabase PKCE client
      // until Resend is configured. Still apply the same server-side rate limits.
      const id = crypto.randomUUID();
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
      const started = await rpc("start", {
        purpose, identifier,
        method: useCode ? "code" : "supabase",
        challenge_id: id,
        code_hash: await sha256(id + ":" + code),
        ip_hash: ip ? await sha256("syren-loyalty:" + ip + ":" + SERVICE) : null,
      });

      if (useCode) {
        if (started.email) {
          const sent = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + Deno.env.get("RESEND_API_KEY"), "Content-Type": "application/json" },
            body: JSON.stringify({
              from: Deno.env.get("RESEND_FROM"),
              to: [started.email],
              subject: "Your Syren Harbour Rewards verification code",
              text: "Your Syren Harbour Rewards code is " + code + ".\n\nThis code expires in 10 minutes. If you didn't request it, you can ignore this email.\n\nSyren Harbour\n71 Water Street, Woods Hole",
            }),
          });
          if (!sent.ok) throw new HttpError("We couldn't send the verification email. Please try again later.", 502);
        }
        return json({ ok: true, method: "code", challenge_id: id });
      }

      if (isEmail) return json({ ok: true, method: "supabase" });

      const challenge = String(body.code_challenge || "");
      if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new HttpError("Please refresh the page and try again.");
      if (started.email) {
        const url = BASE + "/auth/v1/otp?redirect_to=" + encodeURIComponent(redirectUrl(body.redirect_to));
        const sent = await fetch(url, {
          method: "POST",
          headers: { apikey: PUBLIC, Authorization: "Bearer " + PUBLIC, "Content-Type": "application/json" },
          body: JSON.stringify({ email: started.email, create_user: true, code_challenge: challenge, code_challenge_method: "s256" }),
        });
        if (!sent.ok) {
          console.error("syren-loyalty auth email error", sent.status);
          // Keep the response generic so phone lookups do not reveal membership.
          if (sent.status === 429) throw new HttpError("Too many verification requests. Please wait and try again.", 429);
          throw new HttpError("We couldn't send the verification email. Please try again later or sign in with your email address.", 502);
        }
      }
      return json({ ok: true, method: "supabase_phone" });
    }

    if (body.action === "verify") {
      const id = String(body.challenge_id || "");
      const code = String(body.code || "");
      if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{6}$/.test(code)) throw new HttpError("Enter the 6-digit code from your email.");
      const token = randomToken();
      const tokenHash = await sha256(token);
      const verified = await rpc("verify", { challenge_id: id, code_hash: await sha256(id + ":" + code), token_hash: tokenHash });
      return json({ ok: true, session: token, email: verified.email });
    }

    if (body.action === "logout") {
      const custom = req.headers.get("x-loyalty-session");
      if (custom) await rpc("logout", { token_hash: await sha256(custom) });
      return json({ ok: true });
    }

    if (["account", "save", "complete"].includes(body.action)) {
      const auth = await credentials(req, body);
      const profile = body.profile && typeof body.profile === "object" && !Array.isArray(body.profile) ? body.profile : {};
      if (body.action !== "account") {
        for (const key of ["birthday_month", "birthday_day"]) {
          const v = profile[key];
          if (v !== null && v !== undefined && v !== "" && !/^\d{1,2}$/.test(String(v))) throw new HttpError("Choose a valid birthday.");
        }
        if (profile.interests !== undefined && (!Array.isArray(profile.interests) || profile.interests.some((x: unknown) => typeof x !== "string"))) {
          throw new HttpError("Choose valid interests.");
        }
        for (const key of ["sms_opt_in", "email_opt_in"]) {
          if (profile[key] !== undefined && typeof profile[key] !== "boolean") throw new HttpError("Choose valid communication preferences.");
        }
      }
      return json(await rpc(body.action, { ...auth, profile }));
    }
    throw new HttpError("Unknown action.");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error("syren-loyalty unexpected error", (e as Error)?.name || "Error");
    return json({ error: "Rewards are temporarily unavailable. Please try again." }, 500);
  }
});
