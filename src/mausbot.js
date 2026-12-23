/**
 * MausBot brain adapter. The Bot API wire format lives in mausbotTransport.js;
 * everything here is about correlation, notices and safe failure handling.
 * A send happens at most once — later iterations only poll for its reply.
 */

export function makeThreadKey(payload) {
  // MausBot validates thread ids with /^[\w-]{1,128}$/ — a colon is not allowed.
  return payload.isDM ? `dm-${payload.authorId}` : `chan-${payload.channelId}`;
}

function notice(text) {
  return { text, handoff: false };
}

function textReply(content) {
  const t = String(content).trim();
  const capped = t.length > 12_000
    ? `${t.slice(0, 12_000)}\n\n[Long reply shortened; full text is in MausBot.]`
    : t;
  return { text: capped, handoff: false };
}

export async function thinkMausbot(cfg, payload, deps = {}) {
  const request = deps.request || (() => { throw new Error('mausbot transport not wired'); });
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const cfgBot = cfg.mausbot || {};
  const threadKey = makeThreadKey(payload);
  const deadline = now() + (cfgBot.timeoutMs || 120_000);
  const pollMs = cfgBot.pollMs || 2_000;
  let requestId;
  let first = true;
  let lastBusy = false;

  while (now() < deadline) {
    const sending = first;
    const req = sending
      ? { mode: 'send', threadKey, text: payload.text, payload }
      : { mode: 'poll', threadKey, requestId };

    let res;
    try {
      res = await request(cfg, req);
    } catch {
      return requestId
        ? notice('MausBot accepted the message, but the bridge could not read its reply. Continue in MausBot; do not resend.')
        : notice('MausBot delivery is unconfirmed. Check MausBot before sending again; the bridge will not retry.');
    }

    if (res?.error === 'acts_as_me_unavailable') {
      return notice('This MausBot install does not allow tool access for apps. Discord requests are text-only. Check MausBot settings to enable "Acts as me".');
    }
    if (res?.error === 'unauthorized') {
      return notice('MausBot refused the request. Check the Bot API key and access in MausBot settings.');
    }
    if (res?.error === 'timeout') {
      return notice('MausBot did not answer in time. Check MausBot before trying again; the bridge will not resend.');
    }
    if (res?.error === 'busy') {
      if (!sending) {
        return notice('MausBot is still busy on this thread. Wait for the current turn to finish before sending again.');
      }
      // Another input (the app, Telegram, another API client) may be running a
      // turn on this same MausBot thread. The thread is busy, not the message
      // rejected: wait, then retry the send while our overall deadline allows.
      lastBusy = true;
      const remaining = deadline - now();
      if (remaining <= 0) break;
      const retryMs = Math.max(1000, cfgBot.busyRetryMs || 7000);
      await sleep(Math.min(retryMs, remaining));
      continue;
    }
    lastBusy = false;
    if (res?.error === 'rate_limited') {
      return notice('MausBot is rate limiting requests. Try again shortly.');
    }
    if (res?.error === 'unavailable') {
      return notice('MausBot is unavailable right now. Try again shortly.');
    }
    if (res?.error === 'cannot_confine') {
      return notice('This MausBot AI cannot take Bot API calls. Ask the owner to mark the key as acting for them in MausBot.');
    }
    if (res?.delivery === 'rejected') {
      return notice('MausBot rejected the message. Check MausBot for access or usage issues.');
    }
    if (res?.delivery !== 'accepted') {
      return notice('MausBot delivery is unconfirmed. Check MausBot before sending again; the bridge will not retry.');
    }

    // Only now is it safe to stop sending: the message was accepted exactly once.
    first = false;

    if (typeof res.requestId === 'string' && res.requestId) {
      if (requestId && requestId !== res.requestId) {
        return notice('MausBot reply correlation changed. Check MausBot for the reply; do not resend.');
      }
      requestId = res.requestId;
    }

    const reply = res.reply;
    if (reply?.type === 'approval') {
      return notice('MausBot needs your approval. Open MausBot to approve — this bridge does not approve actions.');
    }
    if (reply?.type === 'text' && typeof reply.content === 'string' && reply.content.trim()) {
      return textReply(reply.content);
    }

    await sleep(Math.min(pollMs, Math.max(0, deadline - now())));
  }

  if (!requestId) {
    if (lastBusy) {
      return notice('MausBot stayed busy on this thread while the bridge waited. The message was not sent; try again shortly.');
    }
    return notice('MausBot accepted the message, but the bridge could not read its reply. Check MausBot; do not resend.');
  }
  // The turn may still finish after the bridge deadline. Hand the thread id to
  // the caller so it can keep polling and post the real reply when it arrives.
  return {
    text: 'Still working — I’ll post the result here when it arrives.',
    handoff: false,
    pending: true,
    requestId,
    threadKey,
  };
}
