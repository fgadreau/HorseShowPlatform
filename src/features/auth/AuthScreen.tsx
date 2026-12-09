import { Brand } from "../../components/Brand";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { UserRound } from "lucide-react";
import type { Locale, Translation } from "../../lib/i18n";
import { appEnv } from "../../lib/env";
import { supabase } from "../../lib/supabase";
import { errorMessage } from "../../lib/display";
import { LanguageToggle, NoticeBanner } from "../../components/ui";
import type { UserProfile } from "../../types/domain";
import type { Notice } from "../../types/ui";

const localLoginAccounts = [
  {
    email: "phase1.org-a-admin@example.test",
    label: "Admin association",
    password: "phase1-password",
  },
  {
    email: "phase1.org-a-secretary@example.test",
    label: "Secrétaire",
    password: "phase1-password",
  },
  {
    email: "phase1.org-a-owner@example.test",
    label: "Compétiteur",
    password: "phase1-password",
  },
];

function isLocalHostname() {
  const hostname = window.location.hostname;
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0" || hostname.endsWith(".local") || isPrivateNetworkAddress(hostname);
}

function isLocalSupabaseUrl() {
  try {
    const hostname = new URL(appEnv.supabaseUrl ?? "").hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0";
  } catch {
    return false;
  }
}

function isPrivateNetworkAddress(hostname: string) {
  if (hostname.startsWith("10.") || hostname.startsWith("192.168.")) {
    return true;
  }

  const match = hostname.match(/^172\.(\d{1,2})\./);
  return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
}

function clearLocalSupabaseAuthStorage() {
  if (!isLocalSupabaseUrl()) {
    return;
  }

  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("sb-") && key.endsWith("-auth-token")) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // If storage is blocked, signInWithPassword can still replace the session.
  }
}

function authEmailRedirectUrl() {
  return window.location.origin;
}

export function AuthScreen({
  locale,
  notice,
  t,
  onLocaleChange,
  onNotice,
}: {
  locale: Locale;
  notice: Notice | null;
  t: Translation;
  onLocaleChange: (locale: Locale) => void;
  onNotice: (notice: Notice | null) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">(() => new URLSearchParams(window.location.search).has("invitation") ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [accountType, setAccountType] = useState<NonNullable<UserProfile["type_user"]>>("owner");
  const [busy, setBusy] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const showLocalLogin = isLocalHostname() || isLocalSupabaseUrl();
  const fromInvitation = new URLSearchParams(window.location.search).has("invitation");
  const signUpMissingDetails = mode === "signup" && (!firstName.trim() || !lastName.trim());

  useEffect(() => {
    if (appEnv.deployEnvironment !== "staging" || !supabase) return;
    const controller = new AbortController();
    void fetch(new URL("/auth/v1/settings", appEnv.supabaseUrl), {
      headers: { apikey: appEnv.supabaseKey },
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const settings = await response.json();
      if (!controller.signal.aborted) setGoogleAvailable(settings.external?.google === true);
    }).catch(() => {
      // Email sign-in remains available if the provider settings cannot be loaded.
    });

    function restoreGoogleButton(event: PageTransitionEvent) {
      if (event.persisted) setGoogleBusy(false);
    }
    window.addEventListener("pageshow", restoreGoogleButton);
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", restoreGoogleButton);
    };
  }, []);

  async function handleGoogleSignIn() {
    if (!supabase || !googleAvailable || busy || googleBusy) return;
    setGoogleBusy(true);
    onNotice(null);
    try {
      const callback = new URL("/", window.location.origin);
      callback.searchParams.set("oauth", "google");
      if (fromInvitation) callback.searchParams.set("invitation", "1");
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callback.toString(),
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
    } catch {
      setGoogleBusy(false);
      onNotice({ tone: "error", message: t.auth.googleError });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!supabase || googleBusy) {
      return;
    }

    if (signUpMissingDetails) {
      return;
    }

    setBusy(true);
    onNotice(null);

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const result =
        mode === "signin"
          ? await supabase.auth.signInWithPassword({ email: normalizedEmail, password })
          : await supabase.auth.signUp({
              email: normalizedEmail,
              password,
              options: {
                emailRedirectTo: authEmailRedirectUrl(),
                data: {
                  first_name: firstName.trim(),
                  last_name: lastName.trim(),
                  phone: phone.trim() || null,
                  type_user: accountType,
                },
              },
            });

      if (result.error) {
        throw result.error;
      }

      if (mode === "signup" && !result.data.session) {
        onNotice({ tone: "info", message: t.auth.checkEmail });
      }
    } catch (error) {
      onNotice({ tone: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function handleLocalSignIn(account: (typeof localLoginAccounts)[number]) {
    if (!supabase || googleBusy) {
      return;
    }

    setMode("signin");
    setEmail(account.email);
    setPassword(account.password);
    setBusy(true);
    onNotice(null);
    clearLocalSupabaseAuthStorage();

    try {
      const result = await supabase.auth.signInWithPassword({
        email: account.email,
        password: account.password,
      });

      if (result.error) {
        throw result.error;
      }
    } catch (error) {
      onNotice({
        tone: "error",
        message: `${errorMessage(error)}. If this is a fresh local database, run the Supabase seed first.`,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-panel">
        <div className="brand-lockup">
          <Brand symbol />
          <div>
            <p className="eyebrow">{t.shell.productName}</p>
            <h1>{mode === "signin" ? t.auth.signIn : t.auth.createAccount}</h1>
          </div>
        </div>

        <LanguageToggle locale={locale} onLocaleChange={onLocaleChange} />

        <div className="segmented-control" aria-label="Authentication mode">
          <button className={mode === "signin" ? "active" : ""} type="button" onClick={() => setMode("signin")}>
            {t.auth.signIn}
          </button>
          <button className={mode === "signup" ? "active" : ""} type="button" onClick={() => setMode("signup")}>
            {t.auth.createAccount}
          </button>
        </div>

        {notice ? <NoticeBanner notice={notice} /> : null}

        {googleAvailable ? (
          <div className="auth-google">
            <button className="auth-google-button" disabled={busy || googleBusy} type="button" onClick={() => void handleGoogleSignIn()}>
              <img src="https://developers.google.com/static/identity/images/g-logo.png" width="18" height="18" alt="" referrerPolicy="no-referrer" />
              {t.auth.continueWithGoogle}
            </button>
            {fromInvitation ? <p>{t.auth.googleInvitationHint}</p> : null}
            <div className="auth-method-divider"><span>{t.auth.orUseEmail}</span></div>
          </div>
        ) : null}

        <form className="stack" onSubmit={handleSubmit}>
          {mode === "signup" ? (
            <>
              <div className="form-grid">
                <label>
                  {t.auth.firstName}
                  <input autoComplete="given-name" required value={firstName} onChange={(event) => setFirstName(event.target.value)} />
                </label>
                <label>
                  {t.auth.lastName}
                  <input autoComplete="family-name" required value={lastName} onChange={(event) => setLastName(event.target.value)} />
                </label>
              </div>
              <div className="form-grid">
                <label>
                  {t.auth.phone}
                  <input autoComplete="tel" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
                </label>
                <label>
                  {t.auth.accountType}
                  <select value={accountType} onChange={(event) => setAccountType(event.target.value as NonNullable<UserProfile["type_user"]>)}>
                    <option value="owner">{t.auth.accountTypes.owner}</option>
                    <option value="agent">{t.auth.accountTypes.agent}</option>
                    <option value="secretary">{t.auth.accountTypes.secretary}</option>
                    <option value="admin">{t.auth.accountTypes.admin}</option>
                  </select>
                </label>
              </div>
            </>
          ) : null}
          <label>
            {t.auth.email}
            <input autoComplete="email" required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label>
            {t.auth.password}
            <input
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              minLength={6}
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="primary-button" disabled={busy || googleBusy || signUpMissingDetails} type="submit">
            <UserRound size={18} />
            {busy ? t.auth.working : mode === "signin" ? t.auth.signIn : t.auth.createAccount}
          </button>
        </form>

        {showLocalLogin ? (
          <section className="local-login-panel">
            <div>
              <strong>Accès local</strong>
              <span>Comptes de test créés par le seed Supabase.</span>
            </div>
            <div className="local-login-grid">
              {localLoginAccounts.map((account) => (
                <button className="ghost-button" disabled={busy || googleBusy || !supabase} key={account.email} type="button" onClick={() => handleLocalSignIn(account)}>
                  {account.label}
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </section>
    </main>
  );
}
