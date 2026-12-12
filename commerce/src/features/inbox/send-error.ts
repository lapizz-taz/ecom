import type { InboxPlatform } from '@/services/inbox'

/**
 * A message that did not go, in words anyone on the team understands (12 Dec 2026, the owner: "rewrite the error so
 * normal people can understand"). The stored error keeps Meta's own words and numbers (HTTP status, code, subcode,
 * trace) for support; they stay behind "Details". Matched on what the server writes (failureText in
 * supabase/functions/_shared/inbox/meta.ts and the inbox function), so older messages read the same way.
 */
export interface SendErrorText { text: string; details: string | null }

const APP: Record<string, string> = { FACEBOOK: 'Facebook', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp', WEB: 'The website chat' }

export function friendlySendError(error: string, platform?: InboxPlatform | string | null, byAi = false): SendErrorText {
  const app = APP[String(platform ?? 'FACEBOOK')] ?? 'Facebook'
  const raw = error.trim()
  const details = raw
  const has = (re: RegExp) => re.test(raw)
  let text: string
  if (has(/temporarily stopped this Page|temporarily restricted|temporarily blocked|deemed abusive/i)) {
    text = `Not sent. ${app} has paused messages from this Page for a short while (usually 15 to 20 minutes). `
      + (byAi ? 'The AI will try again by itself.' : 'Send it again in a few minutes.')
      + ' If it keeps happening, check Page Quality in Meta Business Suite.'
  } else if (has(/expired or was revoked|error validating access token|session has expired/i)) {
    text = `Not sent. The connection to this Page has expired. Connect the Page again under Messaging → Channels.`
  } else if (has(/24 hours|outside the allowed window|re-engage/i)) {
    text = `Not sent. ${app} only allows a reply within 24 hours of the customer's last message. It can go once they write again.`
  } else if (has(/not available right now|blocked the Page|cannot be reached|can't receive|unreachable/i)) {
    text = 'Not sent. This customer cannot receive messages right now (they may have blocked the Page).'
  } else if (has(/Delivery unconfirmed|did not answer in time|may or may not have arrived/i)) {
    text = `${app} did not confirm this message. It may have arrived; check with the customer before sending it again.`
  } else if (has(/slow down|too many|rate limit/i)) {
    text = `Not sent. ${app} asked us to slow down. Try again in a minute.`
  } else if (has(/private reply|one private reply/i)) {
    text = 'Not sent. A comment can get only one private message, within 7 days of the comment. Reply under the comment instead.'
  } else if (has(/did not let Fullfilio|permission|not subscribed/i)) {
    text = 'Not sent. Fullfilio needs permission for this Page again. Connect it again under Messaging → Channels and allow everything asked.'
  } else if (has(/disconnected/i)) {
    text = 'Not sent. This Page is disconnected. Connect it again under Messaging → Channels.'
  } else {
    // Anything else: the sentence without the numbers at its end.
    const plain = raw.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/^Meta:\s*/, '').trim()
    text = plain ? `Not sent. ${plain}` : 'Not sent.'
    return { text, details: plain === raw ? null : details }
  }
  return { text, details }
}
