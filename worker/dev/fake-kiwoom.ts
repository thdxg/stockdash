// A local stand-in for Kiwoom's REST server, for development and the end-to-end
// check (scripts/e2e-broker.ts). It answers the TRs the worker uses with the
// documented response shapes (zero-padded numeric strings, signed prices, the
// "A" code prefix, cont-yn/next-key paging), and can inject a 429 and an
// expired token. It is NOT Kiwoom's 모의투자: run `npm run worker -- check`
// against mockapi.kiwoom.com from the registered server for that.

import http from "node:http";

export type FakeHolding = { code: string; name: string; qty: number; avg: number; cur: number };
export type FakeOrder = {
  ordNo: string;
  code: string;
  name: string;
  side: "buy" | "sell";
  ordQty: number;
  ordPrice: number;
  cntrQty: number;
  cntrPrice: number;
  /** Omitted = the response carries empty fee/tax strings (the worker then estimates). */
  fee?: number;
  tax?: number;
  time: string;
};

export type FakeState = {
  deposit: number;
  d2: number;
  holdings: FakeHolding[];
  orders: FakeOrder[];
  /** Fail the next N TR calls with HTTP 429. */
  rateLimitNext: number;
  /** Reject the current token once (code 8005). */
  expireTokenOnce: boolean;
  calls: { apiId: string; contYn: string }[];
  /** ka10059: code → rows (newest first) of [YYYYMMDD, raw foreign net string]; a missing code answers an error. */
  foreign: Record<string, [string, string][]>;
  tokensIssued: number;
};

const pad = (n: number, w = 15) => (n < 0 ? "-" : "") + String(Math.abs(Math.round(n))).padStart(w, "0");
const signed = (n: number) => `+${Math.round(n)}`;

export async function startFakeKiwoom(port = 0): Promise<{ url: string; state: FakeState; close: () => Promise<void> }> {
  const state: FakeState = { deposit: 0, d2: 0, holdings: [], orders: [], rateLimitNext: 0, expireTokenOnce: false, calls: [], foreign: {}, tokensIssued: 0 };
  let token = "";

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const send = (code: number, obj: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(code, { "content-type": "application/json;charset=UTF-8", ...headers });
        res.end(JSON.stringify(obj));
      };
      if (req.url === "/oauth2/token") {
        if (body.grant_type !== "client_credentials" || !body.appkey || !body.secretkey) return send(200, { return_code: 3, return_msg: "인증 실패" });
        state.tokensIssued++;
        token = `fake-token-${state.tokensIssued}-${Math.random().toString(36).slice(2)}`;
        const exp = new Date(Date.now() + 9 * 3600_000 + 24 * 3600_000).toISOString().replace(/[-:T]/g, "").slice(0, 14);
        return send(200, { expires_dt: exp, token_type: "bearer", token, return_code: 0, return_msg: "정상적으로 처리되었습니다" });
      }
      if (req.url === "/oauth2/revoke") return send(200, { return_code: 0, return_msg: "폐기" });

      const apiId = String(req.headers["api-id"] ?? "");
      const contYn = String(req.headers["cont-yn"] ?? "N");
      state.calls.push({ apiId, contYn });
      if (req.headers.authorization !== `Bearer ${token}`) return send(200, { return_code: 3, return_msg: "[8005:Token이 유효하지 않습니다]" });
      if (state.expireTokenOnce) {
        state.expireTokenOnce = false;
        return send(200, { return_code: 3, return_msg: "[8005:Token이 유효하지 않습니다]" });
      }
      if (state.rateLimitNext > 0) {
        state.rateLimitNext--;
        return send(429, { return_code: 5, return_msg: "[1700:허용된 요청 개수를 초과하였습니다. API ID=" + apiId + "]" });
      }
      if (req.url === "/api/dostk/acnt" && apiId === "kt00001") {
        return send(200, {
          entr: pad(state.deposit), d2_entra: pad(state.d2), ord_alow_amt: pad(state.d2), profa_ch: pad(0),
          return_code: 0, return_msg: "조회가 완료되었습니다",
        });
      }
      if (req.url === "/api/dostk/acnt" && apiId === "kt00018") {
        // Two pages when there are 2+ holdings, to exercise cont-yn / next-key.
        const half = Math.ceil(state.holdings.length / 2);
        const second = contYn === "Y" && req.headers["next-key"] === "page2";
        const rows = state.holdings.length > 1 ? (second ? state.holdings.slice(half) : state.holdings.slice(0, half)) : state.holdings;
        const evalTot = state.holdings.reduce((a, h) => a + h.qty * h.cur, 0);
        const purTot = state.holdings.reduce((a, h) => a + h.qty * h.avg, 0);
        const more = state.holdings.length > 1 && !second;
        return send(
          200,
          {
            tot_pur_amt: pad(purTot), tot_evlt_amt: pad(evalTot), tot_evlt_pl: pad(evalTot - purTot), tot_prft_rt: "0.00",
            prsm_dpst_aset_amt: pad(state.d2 + evalTot),
            acnt_evlt_remn_indv_tot: rows.map((h) => ({
              stk_cd: `A${h.code}`, stk_nm: h.name, evltv_prft: pad(h.qty * (h.cur - h.avg)), prft_rt: "0.00",
              pur_pric: pad(h.avg), pred_close_pric: pad(h.cur), rmnd_qty: pad(h.qty), trde_able_qty: pad(h.qty),
              cur_prc: signed(h.cur), pur_amt: pad(h.qty * h.avg), evlt_amt: pad(h.qty * h.cur),
            })),
            return_code: 0, return_msg: "조회가 완료되었습니다",
          },
          more ? { "cont-yn": "Y", "next-key": "page2" } : { "cont-yn": "N", "next-key": "" },
        );
      }
      if (req.url === "/api/dostk/acnt" && apiId === "ka10076") {
        return send(200, {
          cntr: state.orders.map((o) => ({
            ord_no: o.ordNo.padStart(7, "0"), stk_nm: o.name, io_tp_nm: o.side === "buy" ? "현금매수" : "현금매도",
            ord_pric: pad(o.ordPrice, 9), ord_qty: pad(o.ordQty, 9), cntr_pric: pad(o.cntrPrice, 9), cntr_qty: pad(o.cntrQty, 9),
            oso_qty: pad(o.ordQty - o.cntrQty, 9), tdy_trde_cmsn: o.fee == null ? "" : pad(o.fee, 9), ord_stt: o.cntrQty ? "체결" : "접수",
            tdy_trde_tax: o.tax == null ? "" : pad(o.tax, 9), trde_tp: "보통", orig_ord_no: "0000000", ord_tm: o.time.replace(/:/g, ""),
            stk_cd: o.code, stex_tp: "1", stex_tp_txt: "KRX", sor_yn: "N", stop_pric: "",
          })),
          return_code: 0, return_msg: "조회가 완료되었습니다",
        });
      }
      if (req.url === "/api/dostk/stkinfo" && apiId === "ka10059") {
        const rows = state.foreign[body.stk_cd];
        if (!rows) return send(200, { return_code: 2, return_msg: "조회 실패" });
        return send(200, {
          stk_invsr_orgn: rows.filter(([d]) => d <= body.dt).map(([dt, v]) => ({ dt, cur_prc: "+70000", ind_invsr: "0", frgnr_invsr: v, orgn: "0" })),
          return_code: 0, return_msg: "정상적으로 처리되었습니다",
        });
      }
      if (req.url === "/api/dostk/ordr") return send(200, { ord_no: "9999999", dmst_stex_tp: "KRX", return_code: 0, return_msg: "주문 접수" });
      send(404, { return_code: 1, return_msg: `unknown ${req.url} ${apiId}` });
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  return { url: `http://127.0.0.1:${addr.port}`, state, close: () => new Promise((r) => server.close(() => r())) };
}

// `npx tsx worker/dev/fake-kiwoom.ts 8787` serves an empty account for manual tries.
if (process.argv[1]?.endsWith("fake-kiwoom.ts")) {
  startFakeKiwoom(Number(process.argv[2] ?? 8787)).then(({ url }) => console.log(`fake Kiwoom on ${url}`));
}
