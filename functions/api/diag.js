export async function onRequest(context) {
  const cookieUrl = `https://allinonereborn2.online/jstrweb2/cookies.json?t=${Date.now()}`;
  let tok = "";
  try {
    const cRes = await fetch(cookieUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
    const data = await cRes.json();
    for (const item of data) {
      if (item.cookie && item.cookie.includes("__hdnea__=")) {
        tok = item.cookie.split("__hdnea__=")[1].split(";")[0].trim();
        break;
      }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: "cookie fetch failed: " + e.message }), { status: 500 });
  }

  const target = `https://jiotvmblive.cdn.jio.com/bpk-tv/SonyYAYHin_MOB/WDVLive/index.mpd`;

  // Test 1: Query param only
  let res1Status = 0;
  let res1Headers = {};
  try {
    const r1 = await fetch(`${target}?__hdnea__=${tok}`, {
      headers: {
        "User-Agent": "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7",
        "Accept": "*/*"
      }
    });
    res1Status = r1.status;
    r1.headers.forEach((v, k) => { res1Headers[k] = v; });
  } catch (e) {
    res1Status = e.message;
  }

  // Test 2: Cookie header only
  let res2Status = 0;
  let res2Headers = {};
  try {
    const r2 = await fetch(target, {
      headers: {
        "User-Agent": "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7",
        "Accept": "*/*",
        "Cookie": `__hdnea__=${tok}`
      }
    });
    res2Status = r2.status;
    r2.headers.forEach((v, k) => { res2Headers[k] = v; });
  } catch (e) {
    res2Status = e.message;
  }

  // Test 3: Both Query param AND Cookie
  let res3Status = 0;
  let res3Headers = {};
  try {
    const r3 = await fetch(`${target}?__hdnea__=${tok}`, {
      headers: {
        "User-Agent": "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7",
        "Accept": "*/*",
        "Cookie": `__hdnea__=${tok}`
      }
    });
    res3Status = r3.status;
    r3.headers.forEach((v, k) => { res3Headers[k] = v; });
  } catch (e) {
    res3Status = e.message;
  }

  const cfData = context.request.cf || {};

  return new Response(JSON.stringify({
    cfColo: cfData.colo,
    cfCountry: cfData.country,
    tokenPreview: tok.slice(-20),
    test1_query_only: { status: res1Status, server: res1Headers["server"], via: res1Headers["via"], servedBy: res1Headers["x-served-by"] },
    test2_cookie_only: { status: res2Status, server: res2Headers["server"], via: res2Headers["via"], servedBy: res2Headers["x-served-by"] },
    test3_both: { status: res3Status, server: res3Headers["server"], via: res3Headers["via"], servedBy: res3Headers["x-served-by"] }
  }, null, 2), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
  });
}
