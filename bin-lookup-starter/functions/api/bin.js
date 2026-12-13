const valid = value => /^\d{6}(?:\d{2})?$/.test(value);

async function lookup(bin) {
  try {
    const upstream = await fetch(`https://binlist.io/lookup/${bin}/`, {
      signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json', 'Accept-Version': '3' }
    });
    if (upstream.status === 404) return { bin, error: 'Not found' };
    if (upstream.status === 429) return { bin, error: 'Provider rate limit reached' };
    if (!upstream.ok) return { bin, error: `Provider error (${upstream.status})` };
    const data = await upstream.json();
    if (!data || data.success === false || !(data.scheme || data.bank?.name || data.type)) {
      return { bin, error: 'Not found' };
    }
    return { bin, scheme: data.scheme ?? null, type: data.type ?? null,
      level: data.category ?? data.brand ?? null, country: data.country?.name ?? null,
      bank: data.bank?.name ?? null, phone: data.bank?.phone ?? null,
      url: data.bank?.url ?? null };
  } catch { return { bin, error: 'Lookup service unavailable' }; }
}

export async function onRequestGet({ request }) {
  const bin = new URL(request.url).searchParams.get('bin')?.trim() ?? '';
  if (!valid(bin)) return Response.json({ error: 'Invalid BIN: use 6 or 8 digits' }, { status: 400 });
  const result = await lookup(bin);
  return Response.json(result, { status: result.error ? 502 : 200 });
}

export async function onRequestPost({ request }) {
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  if (!Array.isArray(body?.bins) || body.bins.length === 0 || body.bins.length > 25 ||
      !body.bins.every(b => typeof b === 'string' && valid(b))) {
    return Response.json({ error: 'Send an array of 1–25 BINs, each 6 or 8 digits' }, { status: 400 });
  }
  const unique = [...new Set(body.bins)];
  const results = [];
  // Sequential calls avoid bursting through the provider's free-tier limit.
  for (const bin of unique) {
    const result = await lookup(bin);
    results.push(result);
    if (result.error === 'Provider rate limit reached') {
      for (const skipped of unique.slice(results.length)) {
        results.push({ bin: skipped, error: 'Skipped due to provider rate limit' });
      }
      break;
    }
  }
  return Response.json({ requested: body.bins.length, unique: unique.length, results });
}
