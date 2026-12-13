/**
 * A first guess from the name of the graphics chip, so the first picture is already about right; the live measurement (src/ui/tuner.ts) corrects it within
 * seconds. Our own short table, by family: what matters is only which of five levels to begin with. (`@pmndrs/detect-gpu` was looked at on 2026-12-13
 * and left out: its data is 580 kB of scores taken from another company's benchmark site, with no word on whether they may be passed on.)
 *
 * Chrome and Edge give names like "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x46A6) Direct3D11 vs_5_0 ps_5_0, D3D11)". Safari says only "Apple GPU",
 * Firefox names a typical chip of the same class.
 */
export type ChipClass = 0 | 1 | 2 | 3 | 4;

/** The level to begin with: 0 Minimum, 1 Low, 2 Medium, 3 High, 4 Ultra. `cores`: the processor's, for names that say nothing. */
export function guessLevel(name: string, cores = 4): ChipClass {
  const s = name.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|virtualbox|vmware|parallels/.test(s)) return 0;

  if (/apple/.test(s)) {
    const m = /apple m\d+( pro| max| ultra)?/.exec(s);
    if (m) return m[1] ? 4 : 3;
    return cores >= 8 ? 3 : 2; // Safari, or an iPad
  }

  if (/nvidia|geforce|quadro/.test(s)) {
    const rtx = /rtx\s*(\d)\d?(\d)0\b/.exec(s); // 2060, 3050, 4090, 5070
    if (rtx) return Number(rtx[2]) >= 6 ? 4 : 3;
    if (/rtx/.test(s)) return 3; // RTX A2000 and its like
    const gtx = /gtx\s*(\d{3,4})/.exec(s);
    if (gtx) {
      const n = Number(gtx[1]);
      if (n >= 1600) return 3;
      if (n >= 1000) return n >= 1070 ? 4 : n >= 1060 ? 3 : 2;
      return n >= 960 ? 3 : n >= 750 ? 2 : 1;
    }
    if (/\bmx\s*\d|quadro|\bt\d{3,4}\b/.test(s)) return 2;
    return 1;
  }

  if (/radeon|\bamd\b|\bati\b/.test(s)) {
    const rx = /rx\s*(\d{3,4})/.exec(s);
    if (rx) {
      const n = Number(rx[1]);
      if (n >= 5000) return n % 1000 >= 600 || n >= 9000 ? 4 : 3;
      return n >= 570 || (n >= 470 && n < 500) ? 3 : 2;
    }
    if (/\b(6[68]0m|7[68]0m|8\d0m|890m)\b/.test(s)) return 3;
    if (/pro (5\d{3}|w\d{4})|vega (56|64)|radeon vii/.test(s)) return 3;
    if (/vega [36]\b|r[2-5] graphics|\br[2457]\b|hd \d{4}/.test(s)) return 1;
    return 2; // the graphics inside a Ryzen
  }

  if (/intel/.test(s)) {
    if (/arc.*\b[ab][57]\d0\b/.test(s)) return 4;
    if (/arc/.test(s)) return 3;
    if (/iris.*xe/.test(s)) return 2;
    if (/iris/.test(s)) return 1;
    if (/hd graphics (\d{4}|\(|family)|hd graphics \d{4}/.test(s)) return 0; // 2000 to 4600: 2011 to 2014
    return 1;
  }

  if (/adreno/.test(s)) return /adreno.*(x1|x2)/.test(s) ? 2 : 1;
  if (/mali|powervr|videocore/.test(s)) return 1;
  return cores >= 8 ? 2 : 1;
}
