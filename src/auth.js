import { OktaAuth } from '@okta/okta-auth-js'

const rawScopes = import.meta.env.VITE_OKTA_SCOPES
const scopes = rawScopes ? rawScopes.split(' ').filter(Boolean) : ['openid', 'profile', 'email']

export const oktaAuth = new OktaAuth({
  issuer: import.meta.env.VITE_OKTA_ISSUER,
  clientId: import.meta.env.VITE_OKTA_CLIENT_ID,
  redirectUri: `${window.location.origin}/login/callback`,
  scopes,
})

// Separate client used only for the MyAccount API call. It uses the same
// authorization server as the main client but requests the MyAccount scope on
// demand, so sign-in still works if that scope can't be issued.
const orgIssuer = import.meta.env.VITE_OKTA_ISSUER
const MYACCOUNT_SCOPE = 'okta.myAccount.authenticators.read'

export const orgOktaAuth = new OktaAuth({
  issuer: orgIssuer,
  clientId: import.meta.env.VITE_OKTA_CLIENT_ID,
  redirectUri: `${window.location.origin}/login/callback`,
  scopes: ['openid', MYACCOUNT_SCOPE],
  tokenManager: { storageKey: 'okta-org-token-storage', autoRenew: false },
})

// Returns an org access token, reusing a cached one when still valid. Tries a silent
// request using the existing Okta session first, then falls back to a popup.
export async function getOrgAccessToken() {
  const cached = await orgOktaAuth.tokenManager.get('accessToken')
  if (
    cached &&
    !orgOktaAuth.tokenManager.hasExpired(cached) &&
    cached.scopes?.includes(MYACCOUNT_SCOPE)
  ) {
    return cached.accessToken
  }

  let tokens
  try {
    ;({ tokens } = await orgOktaAuth.token.getWithoutPrompt())
  } catch {
    ;({ tokens } = await orgOktaAuth.token.getWithPopup())
  }
  orgOktaAuth.tokenManager.setTokens(tokens)
  if (!tokens.accessToken.scopes?.includes(MYACCOUNT_SCOPE)) {
    throw new Error(
      `Okta issued a token without ${MYACCOUNT_SCOPE}. Granted scopes: ${tokens.accessToken.scopes?.join(' ') || 'none'}`,
    )
  }
  return tokens.accessToken.accessToken
}

// Drops the cached org tokens so the next call requests fresh ones.
export function clearOrgTokens() {
  orgOktaAuth.tokenManager.clear()
}

// Okta end-user enrollment: a browser redirect to
// /idp/bootstrap/enroll-authenticator/{authenticatorId}. Okta signs the user in if
// needed, shows its enrollment page, then redirects to redirect_uri (which must be a
// trusted origin). Nothing is appended to the return URL, so a session flag marks
// that the user is coming back from an enrollment.
const ENROLL_PENDING_KEY = 'okta-enroll-pending'

export const enrollConfig = {
  authenticatorId: import.meta.env.VITE_OKTA_ENROLL_AUTHENTICATOR_ID || null,
  redirectUri: import.meta.env.VITE_OKTA_ENROLL_REDIRECT_URI || `${window.location.origin}/profile`,
}

export function startEnrollment(authenticatorId) {
  sessionStorage.setItem(ENROLL_PENDING_KEY, '1')
  const orgUrl = new URL(import.meta.env.VITE_OKTA_ISSUER).origin
  const params = new URLSearchParams({ redirect_uri: enrollConfig.redirectUri })
  window.location.assign(
    `${orgUrl}/idp/bootstrap/enroll-authenticator/${encodeURIComponent(authenticatorId)}?${params}`,
  )
}

// True once if the user has just returned from startEnrollment.
export function consumeEnrollmentReturn() {
  const pending = sessionStorage.getItem(ENROLL_PENDING_KEY)
  sessionStorage.removeItem(ENROLL_PENDING_KEY)
  return pending === '1'
}
