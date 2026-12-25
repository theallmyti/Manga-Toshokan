// Drawn placeholder covers, unread page-edge leaves, and test background artwork from final-1.
// Used by card.js, edit.js, foryou.js, updates.js and bar.js.

import { coverIsGone, createCoverRetries } from '../core/covers.js';
import { canKeepCovers, keptCover, keptCoverMissing } from '../platform/covers.js';
import { esc, icon, safeImgSrc, times } from './dom.js';

/** Wraps drawn SVG shapes into a 2:3 data URI picture. Dots are the printed screentone. */
function draw(background, shapes) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300" width="400" height="600" preserveAspectRatio="xMidYMid slice"><defs><pattern id="d" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><circle cx="3.500" cy="3.500" r="1.700" fill="#000" fill-opacity=".28"/></pattern><pattern id="w" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><circle cx="4" cy="4" r="1.600" fill="#fff" fill-opacity=".4"/></pattern></defs><rect width="200" height="300" fill="${background}"/>${shapes}</svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/** Wraps a phone-shaped SVG background into a data URI. */
function wide(shapes) {
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 412 915" width="412" height="915" preserveAspectRatio="xMidYMid slice">${shapes}</svg>`);
}

export const COVERS = {
  lamp: draw('#12394a', '<rect width="200" height="150" fill="url(#w)"/><circle cx="158" cy="48" r="26" fill="#f6e3a1"/><path d="M96 92L-20 34V158Z" fill="#ffe9a8" opacity=".9"/><path d="M104 92L220 66V136Z" fill="#ffe9a8" opacity=".45"/><path d="M76 260L86 104h28l10 156z" fill="#f4efe6"/><path d="M100 104h14l10 156h-24z" fill="url(#d)"/><path d="M83 146h34l2 28H81z M79 204h42l2 28H77z" fill="#c8372d"/><rect x="84" y="78" width="32" height="28" rx="4" fill="#16181a"/><rect x="91" y="84" width="18" height="17" rx="3" fill="#ffd75a"/><path d="M78 80q22-30 44 0z" fill="#c8372d"/><path d="M0 258q46-34 92-16t108-10v68H0z" fill="#0a1f29"/><path d="M0 278q25-12 50 0t50 0 50 0 50 0v22H0z" fill="#2b7a8c"/><path d="M0 290q25-10 50 0t50 0 50 0 50 0v10H0z" fill="#8fd0cf"/><path d="M40 60q8-8 14 0 6-8 14 0M22 108q6-6 10 0 4-6 10 0" fill="none" stroke="#f4efe6" stroke-width="3" stroke-linecap="round"/>'),
  mugwort: draw('#f3d7a2', '<circle cx="100" cy="104" r="80" fill="#ef8a52"/><path d="M0 226h200v74H0z" fill="#7a3f2a"/><path d="M0 226h200v74H0z" fill="url(#d)"/><g fill="#4d7a3f" stroke="#1f2a1a" stroke-width="3" stroke-linejoin="round"><path d="M100 150Q60 110 82 52q30 40 18 98zM100 150q40-40 18-98-30 40-18 98zM96 152Q40 150 26 100q52 4 70 52zM104 152q56-2 70-52-52 4-70 52z"/></g><path d="M100 150V80M92 148L50 116M108 148l42-32" fill="none" stroke="#cfe0a0" stroke-width="3" stroke-linecap="round"/><path d="M152 178q34-6 34 24t-40 30" fill="none" stroke="#1a1715" stroke-width="13" stroke-linecap="round"/><path d="M152 178q34-6 34 24t-40 30" fill="none" stroke="#2f5f78" stroke-width="5" stroke-linecap="round"/><path d="M48 190L10 164l14 52 30 22z" fill="#2f5f78" stroke="#1a1715" stroke-width="4" stroke-linejoin="round"/><path d="M42 150h116q14 60-20 104H62q-34-44-20-104z" fill="#3d7a98" stroke="#1a1715" stroke-width="5" stroke-linejoin="round"/><path d="M112 152h44q14 58-20 100h-34q30-40 10-100z" fill="url(#d)"/><path d="M46 180q27 14 54 0t54 0" fill="none" stroke="#f7ecd4" stroke-width="7" stroke-linecap="round"/><path d="M40 152h120" stroke="#1a1715" stroke-width="10" stroke-linecap="round"/>'),
  bell: draw('#0c5a63', '<path d="M0 0h200v110Q100 70 0 110z" fill="#49a6a0"/><path d="M0 0h200v60Q100 30 0 60z" fill="#a9e0cd"/><path d="M8 300V170l16-26 16 26v130zM158 300V150l18-34 18 34v150z" fill="#083f49"/><path d="M36 300V206l12-18 14 18v94zM136 300V198l14-18 12 18v102z" fill="#062e38"/><path d="M18 190h10v14H18zM170 176h12v16h-12zM44 222h8v12h-8z" fill="#ffd168"/><path d="M100 46v30" stroke="#20160a" stroke-width="8"/><path d="M56 196q12-18 14-58a30 34 0 0 1 60 0q2 40 14 58z" fill="#e0a63a"/><path d="M104 76a30 34 0 0 1 26 62q2 40 14 58h-40z" fill="url(#d)"/><path d="M50 196h100" stroke="#8a5a14" stroke-width="12" stroke-linecap="round"/><circle cx="100" cy="212" r="12" fill="#8a5a14"/><path d="M74 152h52" stroke="#8a5a14" stroke-width="5"/><g fill="none" stroke="#d8f5ec" stroke-width="2.500"><circle cx="38" cy="120" r="6"/><circle cx="52" cy="94" r="4"/><circle cx="160" cy="90" r="5"/><circle cx="148" cy="240" r="4"/></g>'),
  foxes: draw('#2a2438', '<circle cx="100" cy="128" r="84" fill="#f3e9d8"/><path d="M34 36l38 60-32 44zM166 36l-38 60 32 44z" fill="#e2652b"/><path d="M42 58l20 40-18 22zM158 58l-20 40 18 22z" fill="#2a1a18"/><path d="M72 96h56l32 44-60 92-60-92z" fill="#f07c35"/><path d="M100 96h28l32 44-60 92z" fill="#cf5622"/><path d="M40 140l60 24v68zM160 140l-60 24v68z" fill="#fffaf0"/><path d="M160 140l-60 24v68z" fill="url(#d)"/><path d="M84 214h32l-16 18z" fill="#1d1214"/><path d="M58 142l26 8-14 10zM142 142l-26 8 14 10z" fill="#1d1214"/><path d="M0 300l50-46 40 30 34-34 76 50z" fill="#b8352b"/><path d="M90 284l34-34 76 50h-92z" fill="#8c241f"/>'),
  baker: draw('#b8251c', times(12, (i) => `<path d="M100 160L${100 + 260 * Math.cos(i * Math.PI / 6)} ${160 + 260 * Math.sin(i * Math.PI / 6)}L${100 + 260 * Math.cos(i * Math.PI / 6 + .26)} ${160 + 260 * Math.sin(i * Math.PI / 6 + .26)}Z" fill="#f2a53a"/>`) + '<circle cx="100" cy="160" r="74" fill="#fff2d6"/><path d="M48 36l16-8 96 190-18 10z" fill="#d9dde2" stroke="#1c1414" stroke-width="4" stroke-linejoin="round"/><path d="M128 238l44-24" stroke="#1c1414" stroke-width="12" stroke-linecap="round"/><path d="M154 232l14 28" stroke="#6b3c1c" stroke-width="13" stroke-linecap="round"/><path d="M154 66c16 10 14 30 2 50l-76 116c-12 18-30 22-42 12s-14-28-2-46L112 82c12-18 28-26 42-16z" fill="#d88a3c" stroke="#1c1414" stroke-width="5"/><path d="M128 84l20 22M108 112l20 24M88 142l20 22M68 172l20 24" stroke="#fff0cf" stroke-width="8" stroke-linecap="round"/><path d="M0 268h200v32H0z" fill="#1c1414"/><path d="M0 268l20-18 20 18 20-18 20 18 20-18 20 18 20-18 20 18 20-18 20 18z" fill="#1c1414"/>'),
  thread: draw('#f0c7b2', '<circle cx="132" cy="98" r="62" fill="#fff6ec"/><circle cx="132" cy="98" r="62" fill="url(#d)" opacity=".5"/><path d="M0 222l40-30 34 24 30-40 44 36 52-26v114H0z" fill="#8a4a52"/><path d="M0 250l28-18 46 30 42-34 40 26 44-24v70H0z" fill="#33202e"/><path d="M22 262h12v14H22zM60 274h10v12H60zM130 262h12v14h-12zM170 258h12v14h-12z" fill="#ffcf6b"/><circle cx="92" cy="128" r="12" fill="#1c1420"/><path d="M86 140l22 4-6 34-22-4z" fill="#1c1420"/><path d="M84 172l-24 18-16-6M96 176l16 22-8 16M106 148l22 10 12-12M88 146l-20 10-8 16" fill="none" stroke="#1c1420" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M140 146C190 120 180 60 120 44S40 60 34 110s-60 40-60 40" fill="none" stroke="#d3202a" stroke-width="5" stroke-linecap="round"/><path d="M84 132l-34 10 10-16z" fill="#d3202a"/>'),
  alley: draw('#173026', '<path d="M0 0h70l18 190L0 300z" fill="#0e1f18"/><path d="M200 0h-70l-18 190 88 110z" fill="#234a38"/><path d="M70 0h60l-18 190H88z" fill="#e9a65a"/><path d="M128 34a26 26 0 1 1-28-22 22 22 0 0 0 28 22z" fill="#fff3d2"/><path d="M88 190h24l88 110H0z" fill="#5c3d2a"/><path d="M88 190h24l88 110H0z" fill="url(#d)"/><path d="M20 60Q100 110 180 60" fill="none" stroke="#0a120e" stroke-width="3"/><g fill="#e6402e"><ellipse cx="44" cy="96" rx="17" ry="22"/><ellipse cx="156" cy="96" rx="17" ry="22"/><ellipse cx="78" cy="138" rx="11" ry="15"/><ellipse cx="122" cy="138" rx="11" ry="15"/></g><g fill="#ffd98a"><ellipse cx="44" cy="98" rx="8" ry="14"/><ellipse cx="156" cy="98" rx="8" ry="14"/><ellipse cx="78" cy="139" rx="5" ry="9"/><ellipse cx="122" cy="139" rx="5" ry="9"/></g><path d="M84 270q-4-34 8-42l-4-14 10 6h6l10-6-4 14c14 10 12 30 10 42z" fill="#0a120e"/><path d="M120 266q24 2 22-24" fill="none" stroke="#0a120e" stroke-width="7" stroke-linecap="round"/>'),
  orchard: draw('#f0bb35', '<path d="M0 300V226q60-30 100-30t100 30v74z" fill="#5d6a2c"/><path d="M0 226q60-30 100-30t100 30v74H0z" fill="url(#d)"/><rect x="46" y="70" width="108" height="122" rx="34" fill="#8d979c" stroke="#1d1f20" stroke-width="5"/><path d="M110 72h16q28 2 28 34v52q0 32-30 34h-14z" fill="url(#d)"/><rect x="62" y="104" width="76" height="40" rx="20" fill="#1d1f20"/><circle cx="106" cy="124" r="13" fill="#e9f7ff"/><circle cx="106" cy="124" r="6" fill="#2f8fb5"/><path d="M74 166h52M74 176h52" stroke="#1d1f20" stroke-width="4" stroke-linecap="round"/><path d="M100 70V40q0-16 18-18" fill="none" stroke="#1d1f20" stroke-width="5" stroke-linecap="round"/><path d="M118 22q18-10 26 6-18 10-26-6z" fill="#5d6a2c"/><path d="M62 192l-14 108M138 192l14 108" stroke="#1d1f20" stroke-width="10"/><g fill="#c92f26"><circle cx="24" cy="44" r="20"/><circle cx="176" cy="76" r="22"/><circle cx="20" cy="196" r="17"/><circle cx="98" cy="262" r="22"/></g><g fill="#fff" opacity=".7"><circle cx="17" cy="37" r="5"/><circle cx="168" cy="68" r="5"/><circle cx="90" cy="254" r="5"/></g>'),
  radio: draw('#2f6cab', '<circle cx="100" cy="112" r="66" fill="#f7d9c4"/><path d="M34 112a66 66 0 0 0 132 0z" fill="#f0a58d"/><path d="M0 214l56-60 36 34 44-58 64 76v94H0z" fill="#dcecf5"/><path d="M136 130l64 76v94h-60z" fill="url(#d)"/><path d="M0 250q60-28 110-8t90-6v64H0z" fill="#fff"/><path d="M76 250L100 70l24 180M82 206h36M87 168h26M92 130h16M82 206l31-38M118 206l-31-38M87 168l21-38M113 168l-21-38" fill="none" stroke="#14263d" stroke-width="4.500" stroke-linejoin="round"/><circle cx="100" cy="66" r="7" fill="#d4322c"/><path d="M78 56q-10 12 0 24M122 56q10 12 0 24M64 46q-18 22 0 44M136 46q18 22 0 44" fill="none" stroke="#14263d" stroke-width="4" stroke-linecap="round"/><g fill="#fff">' + times(22, (i) => `<circle cx="${(i * 67) % 200}" cy="${(i * 43) % 210}" r="${2 + i % 3}"/>`) + '</g><path d="M30 268v-18l14-12 14 12v18z" fill="#8f2c28"/><path d="M40 256h8v12h-8z" fill="#ffd778"/>'),
  kitchen: draw('#e4573d', '<path d="M0 0h200v130H0z" fill="#f6b65f"/><circle cx="100" cy="108" r="54" fill="#fff0cb"/><path d="M0 130q22-28 46-8 4-34 40-26 34 8 24 34 20-30 44-12 22 18 46 6v46H0z" fill="#1f5f86"/><path d="M0 146q22-20 46-4 30-20 60 0t50-4 44 2v40H0z" fill="#7fc3cf"/><path d="M22 176h156q0 92-78 92t-78-92z" fill="#fbf4e6" stroke="#1a1515" stroke-width="5" stroke-linejoin="round"/><path d="M100 178h78q0 90-78 90z" fill="url(#d)"/><path d="M30 196q70 18 140 0" fill="none" stroke="#c22d28" stroke-width="9"/><path d="M14 176h172" stroke="#1a1515" stroke-width="9" stroke-linecap="round"/><circle cx="74" cy="164" r="17" fill="#fff"/><circle cx="74" cy="164" r="9" fill="#f5a32a"/><path d="M98 172q0-26 24-26t26 26z" fill="#f2a7a0" stroke="#1a1515" stroke-width="3"/><path d="M128 172l44-110M140 172l46-104" stroke="#5a2f1b" stroke-width="6" stroke-linecap="round"/><path d="M60 138q-12-18 0-34t0-34M96 132q-12-18 0-34t0-34" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/><path d="M74 268h52l8 18H66z" fill="#1a1515"/>'),
  tideglass: draw('#dcefe9', '<path d="M60 40h80v12H60zM60 248h80v12H60z" fill="#4a3426"/><path d="M68 52h64q0 60-26 98 26 38 26 98H68q0-60 26-98-26-38-26-98z" fill="#fff" stroke="#24414a" stroke-width="5"/><path d="M74 92q14-14 28 0t25 0q-6 34-27 56-20-22-26-56z" fill="#2c8aa0"/><path d="M72 246q2-30 28-44 26 14 28 44z" fill="#1d6377"/><path d="M100 150v50" stroke="#2c8aa0" stroke-width="5"/><path d="M0 284q25-14 50 0t50 0 50 0 50 0v16H0z" fill="#2c8aa0"/>'),
  crane: draw('#eebd95', '<path d="M118 0h82v300h-60q10-180-22-300z" fill="url(#d)"/><path d="M0 0h200v84Q168 60 150 118 140 60 112 82 92 66 62 132 58 84 0 176z" fill="#17151a"/><path d="M40 40q22 20 14 60M90 20q14 24 2 50M150 20q16 30 10 60" fill="none" stroke="#6a6470" stroke-width="4" stroke-linecap="round"/><path d="M38 184q60-54 132-12-28 34-76 34-38-2-56-22z" fill="#fff"/><circle cx="108" cy="178" r="27" fill="#2e7f86"/><circle cx="108" cy="178" r="27" fill="url(#d)"/><circle cx="108" cy="178" r="12" fill="#0f1416"/><circle cx="117" cy="168" r="8" fill="#fff"/><circle cx="98" cy="190" r="4" fill="#fff"/><path d="M30 190q66-72 148-18" fill="none" stroke="#17151a" stroke-width="13" stroke-linecap="round"/><path d="M60 204q34 14 80-6" fill="none" stroke="#17151a" stroke-width="4" stroke-linecap="round"/><path d="M46 142q60-38 122-16" fill="none" stroke="#17151a" stroke-width="10" stroke-linecap="round"/><path d="M0 248q100-40 200-6v58H0z" fill="#b1302a"/><path d="M0 270q100-40 200-6v36H0z" fill="#7e1d1c"/>'),
  rain: draw('#e8dcc0', times(9, (i) => `<ellipse cx="${126 - i * 3}" cy="${90 + i * 2}" rx="${16 + i * 17}" ry="${12 + i * 15}" fill="none" stroke="#5d7f86" stroke-width="2.500"/>`) + '<path d="M30 170a70 62 0 0 1 140 0q-12-14-24 0-11-14-23 0-12-14-23 0-12-14-23 0-11-14-23 0-12-14-24 0z" fill="#1f4e5c"/><path d="M100 108a70 62 0 0 1 70 62q-12-14-24 0-11-14-23 0-12-14-23 0z" fill="url(#d)"/><path d="M100 100v140q0 20-18 20" fill="none" stroke="#2a1d16" stroke-width="6" stroke-linecap="round"/><path d="M88 300l-6-86q18-26 40 0l-4 86z" fill="#c04b2e"/><circle cx="102" cy="194" r="18" fill="#2a1d16"/><g stroke="#1f4e5c" stroke-width="4" stroke-linecap="round"><path d="M20 30l-8 24M60 14l-8 24M176 30l-8 24M24 220l-8 24M184 210l-8 24M150 262l-8 24M44 268l-8 20"/></g>'),
  colossus: draw('#1d2b4f', '<rect width="200" height="180" fill="url(#w)" opacity=".6"/><circle cx="150" cy="54" r="28" fill="#fbe7a6"/><path d="M-10 300V190q10-84 92-88 60 0 78 40 8 16 26 22 18 6 8 22-8 10-2 20 10 18-12 26-14 6-10 26 4 42-40 42z" fill="#7a8fa3"/><path d="M-10 300V190q10-84 92-88 10 0 18 2-60 40-44 196z" fill="url(#d)"/><path d="M104 170q18 14 36 2" fill="none" stroke="#15203a" stroke-width="6" stroke-linecap="round"/><path d="M98 148q20-12 44-4" fill="none" stroke="#15203a" stroke-width="5" stroke-linecap="round"/><path d="M150 226q18 6 28-4" fill="none" stroke="#15203a" stroke-width="5" stroke-linecap="round"/><path d="M18 120l12-26 10 20 12-24 12 22 12-22 8 18" fill="none" stroke="#3f7a4e" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M36 300v-34l18-16 18 16v34z" fill="#e07a3c"/><path d="M48 276h12v24H48z" fill="#ffe08a"/>'),
  thorn: draw('#f1e4e0', '<path d="M22 300V130a78 84 0 0 1 156 0v170z" fill="#26433a"/><path d="M42 300V136a58 64 0 0 1 116 0v164z" fill="#e9b8a8"/><path d="M42 300V136a58 64 0 0 1 116 0v164z" fill="url(#d)" opacity=".6"/><path d="M100 300V176M100 250q-30-4-36-28M100 226q28-2 34-24" fill="none" stroke="#1d3129" stroke-width="7" stroke-linecap="round"/><path d="M64 222q-18-2-20-20 20 0 20 20zM134 202q20-2 22-20-22 0-22 20z" fill="#3b6b4f"/><circle cx="100" cy="140" r="46" fill="#b01f30"/><path d="M100 94a46 46 0 0 1 0 92q30-40 0-92z" fill="url(#d)"/><path d="M70 136q30-34 60 0-6 34-32 32-22-2-18-22 6-18 24-12 10 6 4 16" fill="none" stroke="#5c0c18" stroke-width="5" stroke-linecap="round"/><path d="M56 160q20 34 62 20" fill="none" stroke="#5c0c18" stroke-width="5" stroke-linecap="round"/>'),
  kite: draw('#63b4d1', '<path d="M0 60q40-22 70 0t70-6 60 8v30H0z" fill="#fff" opacity=".65"/><path d="M0 250q50-50 100-22t100-18v90H0z" fill="#e0b64a"/><path d="M0 272q60-34 110-12t90-10v50H0z" fill="#a67a22"/><path d="M0 272q60-34 110-12t90-10v50H0z" fill="url(#d)"/><path d="M126 22l54 44-40 70-60-46z" fill="#d8322b" stroke="#1a1718" stroke-width="5" stroke-linejoin="round"/><path d="M126 22l14 114M180 66L80 90" stroke="#1a1718" stroke-width="3"/><path d="M126 22l54 44-46 11z" fill="#f6c842"/><path d="M140 136q30 34 0 54t-40 54" fill="none" stroke="#1a1718" stroke-width="3"/><path d="M146 160l14-6v16zM146 160l-14-4 2 14zM140 192l14 2-8 14zM140 192l-14-6-2 14z" fill="#fff"/><circle cx="92" cy="240" r="9" fill="#1a1718"/><path d="M84 250h18l4 30H80z" fill="#1a1718"/><path d="M96 254l8-12" stroke="#1a1718" stroke-width="6" stroke-linecap="round"/><path d="M28 120l34 14-24 26zM20 190l22 8-16 18z" fill="#fff" stroke="#1a1718" stroke-width="3" stroke-linejoin="round"/>'),
  alley2: draw('#2b1f3a', '<circle cx="100" cy="120" r="78" fill="#f3c46b"/><path d="M0 300V150l40-30 34 24v156zM200 300V140l-44-28-30 32v156z" fill="#17101f"/><path d="M74 144h52v156H74z" fill="url(#d)"/><path d="M100 20v44" stroke="#17101f" stroke-width="4"/><ellipse cx="100" cy="100" rx="30" ry="38" fill="#d8402f" stroke="#17101f" stroke-width="5"/><ellipse cx="100" cy="102" rx="13" ry="24" fill="#ffe1a0"/><path d="M84 284q-4-34 8-42l-4-14 10 6h6l10-6-4 14c14 10 12 30 10 42z" fill="#0c0812"/>'),
  glasshour: draw('#3b2430', '<circle cx="100" cy="130" r="82" fill="#e8c3b2"/><path d="M100 40l62 90-62 110-62-110z" fill="#7d2f45"/><path d="M100 40l62 90-62 110z" fill="url(#d)"/><path d="M100 84l30 46-30 56-30-56z" fill="#f6e6d8"/><path d="M0 270q50-26 100 0t100 0v30H0z" fill="#1d1017"/>'),
};

/** Draws a loud, high-contrast street background for readability testing over a picture. */
export function streetPicture() {
  let seed = 7;
  /** Repeatable random number from 0 to 1. */
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const colors = ['#ffffff', '#000000', '#e8352b', '#f7c325', '#1f7bb8', '#2f9a57', '#f08a3c', '#f4d9c0'];
  let out = '<rect width="412" height="915" fill="#ffd9a0"/><circle cx="300" cy="150" r="110" fill="#fff"/>';
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 7; i++) {
      const x = i * 64 - 20 + rnd() * 20;
      const y = 120 + row * 150 + rnd() * 70;
      const w = 52 + rnd() * 30;
      out += `<path d="M${x} 915V${y}l${w / 2}-30 ${w / 2} 30V915z" fill="${colors[Math.floor(rnd() * 8)]}" stroke="#111" stroke-width="3"/>`;
      for (let k = 0; k < 6; k++) {
        out += `<rect x="${x + 8 + (k % 2) * 22}" y="${y + 14 + Math.floor(k / 2) * 30}" width="14" height="18" fill="${colors[Math.floor(rnd() * 8)]}" stroke="#111" stroke-width="2"/>`;
      }
    }
  }
  for (let i = 0; i < 14; i++) {
    out += `<path d="M0 ${60 + i * 62}Q206 ${130 + i * 60 + rnd() * 40} 412 ${50 + i * 64}" fill="none" stroke="${i % 2 ? '#111' : '#fff'}" stroke-width="3"/><ellipse cx="${rnd() * 412}" cy="${100 + i * 60}" rx="13" ry="18" fill="${colors[i % 8]}" stroke="#111" stroke-width="3"/>`;
  }
  return wide(out);
}

/** Draws calm hills at dusk. */
export function hillsPicture() {
  return wide('<rect width="412" height="915" fill="#c9b7a6"/><circle cx="280" cy="260" r="90" fill="#f4e6cf"/>'
    + times(6, (i) => `<path d="M0 ${380 + i * 92}q${80 + i * 14}-${110 - i * 8} 206-20t206 ${i % 2 ? 24 : -24}v700H0z" fill="${['#8f8a86', '#746f70', '#5c585c', '#47444b', '#34323a', '#232229'][i]}"/>`));
}

const CUSTOM_PICTURES = new Map();

/** Stores a user-picked picture data URI under an ID and returns that ID. */
export function rememberCustomPicture(id, dataUrl) {
  const safe = safeImgSrc(dataUrl);
  if (safe) CUSTOM_PICTURES.set(id, safe);
  return id;
}

/** Draws a night sky with a moon and stars. */
export function nightPicture() {
  return wide('<rect width="412" height="915" fill="#101426"/><circle cx="300" cy="170" r="64" fill="#e9ecf5"/><circle cx="276" cy="156" r="60" fill="#101426"/>'
    + times(70, (i) => `<circle cx="${(i * 97) % 412}" cy="${(i * 233) % 640}" r="${1 + (i % 3) * 0.6}" fill="#fff" opacity="${0.35 + (i % 4) * 0.15}"/>`)
    + '<path d="M0 760l90-120 70 70 90-150 90 130 72-70v295H0z" fill="#070912"/>');
}

/** Draws blossom petals falling past a dusk sky. */
export function blossomPicture() {
  return wide('<rect width="412" height="915" fill="#3d2433"/><circle cx="90" cy="210" r="120" fill="#7a4258"/>'
    + times(60, (i) => `<ellipse cx="${(i * 131) % 412}" cy="${(i * 211) % 915}" rx="${6 + (i % 4) * 2}" ry="${3 + (i % 3)}" fill="#f4b6c8" opacity="${0.3 + (i % 5) * 0.12}" transform="rotate(${(i * 47) % 180} ${(i * 131) % 412} ${(i * 211) % 915})"/>`)
    + '<path d="M412 0C330 60 300 130 190 150M300 98c-6 40-30 70-74 82" stroke="#1c0f18" stroke-width="12" fill="none" stroke-linecap="round"/>');
}

/** Draws rows of waves. */
export function wavesPicture() {
  return wide('<rect width="412" height="915" fill="#0f2a38"/>'
    + times(14, (i) => `<path d="M-20 ${250 + i * 50}${times(6, () => 'q40-34 80 0')}V915H-20z" fill="${i % 2 ? '#14384a' : '#102f3f'}" stroke="#2c6479" stroke-width="2"/>`));
}

/** Draws loose ink strokes on dark paper. */
export function inkPicture() {
  return wide('<rect width="412" height="915" fill="#161616"/>'
    + times(9, (i) => `<path d="M${-40 + (i % 3) * 30} ${90 + i * 100}C120 ${20 + i * 104} 260 ${220 + i * 80} ${460 - (i % 4) * 30} ${80 + i * 96}" stroke="#fff" stroke-opacity="${0.05 + (i % 3) * 0.04}" stroke-width="${10 + (i % 4) * 12}" fill="none" stroke-linecap="round"/>`));
}

/** Draws layered sand dunes. */
export function dunesPicture() {
  return wide('<rect width="412" height="915" fill="#2a1d16"/><circle cx="110" cy="240" r="70" fill="#d98e52"/>'
    + times(5, (i) => `<path d="M0 ${470 + i * 90}Q${120 + i * 30} ${380 + i * 90} 250 ${470 + i * 92}T412 ${450 + i * 90}V915H0z" fill="${['#6b4630', '#573826', '#432b1e', '#301f17', '#1f140f'][i]}"/>`));
}

/** Draws manga screentone dots fading across the page. */
export function tonePicture() {
  return wide('<rect width="412" height="915" fill="#1d1d1d"/>'
    + times(36, (row) => times(17, (col) => `<circle cx="${col * 26 + (row % 2) * 13}" cy="${row * 26}" r="${Math.max(0.5, 7 - row * 0.19).toFixed(1)}" fill="#fff" opacity=".13"/>`)));
}

/** A screentone pattern of round dots for the phone-shaped backgrounds; pair it with fill="url(#id)". */
const dots = (id, size, r, fill, opacity) => `<defs><pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="${fill}" fill-opacity="${opacity}"/></pattern></defs>`;

/** Draws giant offset circles on a sunny field. */
export function sunnyPicture() {
  return wide('<rect width="412" height="915" fill="#ffc531"/>'
    + '<circle cx="340" cy="230" r="190" fill="#ff8a2a"/><circle cx="340" cy="230" r="95" fill="#ff5d5d"/>'
    + '<circle cx="40" cy="640" r="250" fill="#ff6f91"/><circle cx="40" cy="640" r="140" fill="#ff8a2a"/>'
    + '<path d="M132 915a170 170 0 0 1 340 0z" fill="#1fb6a6"/><circle cx="84" cy="110" r="34" fill="#1fb6a6"/>');
}

/** Draws wide slanted bands with two big discs. */
export function slantPicture() {
  const bands = ['#38b6ff', '#ff5fa2', '#ffcb2e', '#35d0a0', '#8f6bff'];
  return wide('<rect width="412" height="915" fill="#38b6ff"/>'
    + times(5, (i) => `<path d="M0 ${150 + i * 180}L412 ${-30 + i * 180}v190L0 ${340 + i * 180}z" fill="${bands[(i + 1) % 5]}"/>`)
    + '<circle cx="96" cy="190" r="72" fill="#ffcb2e"/><circle cx="322" cy="726" r="92" fill="#ff7a3d"/><circle cx="322" cy="726" r="42" fill="#38b6ff"/>');
}

/** Draws manga speed lines bursting out of a sunny middle. */
export function zoomPicture() {
  const cx = 206, cy = 340, R = 820;
  /** A point on the circle around the burst centre. */
  const at = (a, r) => `${Math.round(cx + Math.cos(a) * r)} ${Math.round(cy + Math.sin(a) * r)}`;
  /** One ring of wedges with their tips at radius near. */
  const rays = (n, turn, half, near, fill) => `<path d="${times(n, (i) => {
    const a = (i / n) * Math.PI * 2 + turn;
    return `M${at(a, near + (i % 3) * 34)}L${at(a - half, R)}L${at(a + half, R)}z`;
  })}" fill="${fill}"/>`;
  return wide('<rect width="412" height="915" fill="#ffcb1f"/>'
    + rays(16, 0, 0.1, 150, '#ff9f1c')
    + rays(16, 0.196, 0.045, 250, '#ff5a36')
    + '<circle cx="206" cy="340" r="112" fill="#ffe14d"/><circle cx="206" cy="340" r="62" fill="#fff3b0"/>');
}

/** Draws big soda bubbles and a splash of pop blobs. */
export function fizzPicture() {
  const bubbles = [[322, 150, 34], [268, 214, 15], [356, 250, 20], [64, 372, 12], [384, 462, 26], [40, 520, 30], [358, 610, 14], [92, 640, 18]];
  return wide('<rect width="412" height="915" fill="#2f7cf6"/>' + dots('t', 16, 3.2, '#fff', 0.3)
    + '<path d="M-20 -20H230C262 60 196 92 176 150S150 270 70 262-20 232-20 232z" fill="#ff4fa0"/>'
    + '<path d="M-20 -20H230C262 60 196 92 176 150S150 270 70 262-20 232-20 232z" fill="url(#t)"/>'
    + '<path d="M432 660C356 640 318 690 262 726S132 726 86 790 40 900-20 935H432z" fill="#c6f432"/>'
    + '<path d="M432 790C380 776 342 812 300 846S220 880 196 935H432z" fill="#ffd21f"/>'
    + bubbles.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#fff" stroke-width="5"/><path d="M${x - r * 0.55} ${y - r * 0.1}q${r * 0.08}-${r * 0.42} ${r * 0.48}-${r * 0.5}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`).join(''));
}

/** Draws fat seventies stripes that swing round in two big bends. */
export function groovePicture() {
  const colors = ['#e4572e', '#f29e4c', '#f2c14e', '#2a9d8f'];
  const stripes = (d) => times(4, (i) => `<path d="${d(i * 44)}" fill="none" stroke="${colors[i]}" stroke-width="45.5"/>`);
  return wide('<rect width="412" height="915" fill="#4a2c2a"/>'
    + stripes((o) => `M-30 ${120 + o}H210a${200 - o} ${200 - o} 0 0 1 ${200 - o} ${200 - o}V${430}a${90 + o} ${90 + o} 0 0 0 ${90 + o} ${90 + o}`)
    + stripes((o) => `M442 ${830 - o}H200a${190 - o} ${190 - o} 0 0 1-${190 - o}-${190 - o}V560a${80 + o} ${80 + o} 0 0 0-${80 + o}-${80 + o}`));
}

/** Draws party confetti: squiggles, triangles, rings and dashes. */
export function confettiPicture() {
  const colors = ['#ffd23f', '#ff5fa2', '#2ee6c5', '#ff7a3d', '#6fb7ff'];
  const shapes = [
    (c) => `<path d="M-30 0q10-18 20 0t20 0 20 0" fill="none" stroke="${c}" stroke-width="8" stroke-linecap="round"/>`,
    (c) => `<path d="M0-22L22 18h-44z" fill="${c}"/>`,
    (c) => `<circle r="15" fill="none" stroke="${c}" stroke-width="9"/>`,
    (c) => `<path d="M-18 0h36" stroke="${c}" stroke-width="12" stroke-linecap="round"/>`,
    (c) => `<path d="M-19 10a19 19 0 0 1 38 0z" fill="${c}"/>`,
  ];
  // Hand-placed spots: busiest at the top, bottom and sides, open where card text sits.
  const spots = [[55, 70], [175, 45], [300, 90], [385, 30], [115, 155], [245, 175], [370, 215], [35, 250], [185, 300], [340, 360], [60, 410], [225, 455], [390, 500], [120, 545], [300, 590], [35, 640], [200, 670], [355, 700], [95, 750], [265, 775], [395, 830], [45, 860], [170, 845], [305, 880]];
  return wide('<rect width="412" height="915" fill="#2d1e6b"/>'
    + spots.map(([x, y], i) => `<g transform="translate(${x} ${y})rotate(${(i * 67) % 360})">${shapes[(i * 2 + (i >> 2)) % 5](colors[(i * 3) % 5])}</g>`).join(''));
}

/** Draws a checkerboard that wobbles like a flag. */
export function checkerPicture() {
  // Each grid corner is pushed by a sine wave, so neighbouring squares stay joined.
  const pt = (c, r) => `${Math.round(c * 69 - 69 + 24 * Math.sin(r * 0.8))} ${Math.round(r * 69 - 69 + 24 * Math.sin(c * 1.05))}`;
  let squares = '';
  for (let r = 0; r < 16; r++) {
    for (let c = r % 2; c < 8; c += 2) squares += `M${pt(c, r)}L${pt(c + 1, r)} ${pt(c + 1, r + 1)} ${pt(c, r + 1)}z`;
  }
  return wide(`<rect width="412" height="915" fill="#ff5a5f"/><path d="${squares}" fill="#5b2a86"/>`);
}

/** Draws memphis squiggles, rings, triangles and confetti. */
export function noodlePicture() {
  /** One wavy stroke starting at x, y. */
  const squiggle = (x, y, turn, c) => `<path d="M${x} ${y}q15-26 30 0t30 0 30 0 30 0" transform="rotate(${turn} ${x + 60} ${y})" fill="none" stroke="${c}" stroke-width="11" stroke-linecap="round"/>`;
  const confetti = [[182, 92], [40, 232], [236, 268], [382, 318], [28, 438], [394, 540], [196, 612], [44, 704], [262, 746], [150, 838], [372, 872], [312, 448], [110, 500]];
  return wide('<rect width="412" height="915" fill="#5b2bb5"/>' + dots('n', 12, 2.6, '#1d1140', 0.55)
    + '<circle cx="330" cy="190" r="74" fill="#ff5fa2"/><circle cx="330" cy="190" r="74" fill="url(#n)"/>'
    + '<path d="M50 560l92 26-66 70z" fill="#ffd429"/><path d="M36 548l92 26-66 70z" fill="none" stroke="#fff" stroke-width="4"/>'
    + '<path d="M250 640a70 70 0 0 0 140 0z" fill="#21d4c2"/>'
    + squiggle(34, 142, -18, '#ffd429') + squiggle(8, 342, 62, '#21d4c2') + squiggle(300, 408, -70, '#ffd429')
    + squiggle(128, 718, 14, '#ff5fa2') + squiggle(250, 826, -24, '#fff') + squiggle(20, 820, 30, '#21d4c2')
    + '<g fill="none" stroke-width="10"><circle cx="102" cy="264" r="26" stroke="#fff"/><circle cx="356" cy="756" r="20" stroke="#ffd429"/></g>'
    + confetti.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${5 + (i % 3) * 2}" fill="${['#ffd429', '#21d4c2', '#ff5fa2', '#fff'][i % 4]}"/>`).join(''));
}

/** Draws broad stair blocks climbing across the screen. */
export function stepsPicture() {
  const colors = ['#3c4a7a', '#4f5d95', '#7a5c99', '#a85d88', '#c96f6f'];
  return wide('<rect width="412" height="915" fill="#2b355c"/>'
    + times(5, (i) => `<path d="M0 ${330 + i * 130}h103v-55h103v-55h103v-55h103V915H0z" fill="${colors[i]}"/>`)
    + '<circle cx="100" cy="140" r="56" fill="#e3a36b"/>');
}

/** Draws soft dusk ribbons drifting under a low moon. */
export function driftPicture() {
  /** One soft swell from height y to the bottom. */
  const swell = (y, a, b, fill) => `<path d="M0 ${y}C100 ${y - a} 180 ${y + b} 270 ${y}S380 ${y - b} 412 ${y - 24}V915H0z" fill="${fill}"/>`;
  return wide('<rect width="412" height="915" fill="#4b4a8f"/>'
    + '<circle cx="292" cy="212" r="76" fill="#ffc9a3"/>'
    + swell(300, 80, 46, '#6a5aa6') + swell(420, -50, 60, '#8b64a8') + swell(548, 70, -30, '#b46c9c')
    + swell(676, -40, 56, '#d97b8c') + swell(800, 60, 30, '#f09a86')
    + '<path d="M36 132q30-22 60 0t60 0M70 164q24-18 48 0t48 0" fill="none" stroke="#a9a4e0" stroke-width="7" stroke-linecap="round"/>');
}

/** The drawn backgrounds offered on the Background screen, in order. */
export const BACKGROUNDS = [['blank', 'Blank'], ['night', 'Night'], ['blossom', 'Blossom'], ['waves', 'Waves'], ['ink', 'Ink'], ['dunes', 'Dunes'], ['tone', 'Screentone'], ['hills', 'Hills'], ['street', 'Street'], ['sunny', 'Sunny'], ['slant', 'Slant'], ['zoom', 'Zoom'], ['fizz', 'Fizz'], ['groove', 'Groove'], ['confetti', 'Confetti'], ['checker', 'Checker'], ['noodle', 'Noodle'], ['steps', 'Steps'], ['drift', 'Drift']];

const DRAWN = { street: streetPicture, hills: hillsPicture, night: nightPicture, blossom: blossomPicture, waves: wavesPicture, ink: inkPicture, dunes: dunesPicture, tone: tonePicture, sunny: sunnyPicture, slant: slantPicture, zoom: zoomPicture, fizz: fizzPicture, groove: groovePicture, confetti: confettiPicture, checker: checkerPicture, noodle: noodlePicture, steps: stepsPicture, drift: driftPicture };

/** Resolves a background setting ('blank' | 'street' | 'hills' | custom id | data/blob URI) to a safe image URI or ''. */
export function pictureUrl(bg) {
  if (!bg || bg === 'blank') return '';
  if (Object.hasOwn(DRAWN, bg)) return DRAWN[bg]();
  if (CUSTOM_PICTURES.has(bg)) return CUSTOM_PICTURES.get(bg);
  return safeImgSrc(bg);
}

/** Resolves a cover value (key in COVERS or safe data/blob/local URI) to an img src or ''. */
export function coverSrc(cover) {
  if (!cover) return '';
  if (Object.hasOwn(COVERS, cover)) return COVERS[cover];
  return safeImgSrc(cover);
}

export const COVER_ROOT_MARGIN = '400px 0px';
const MAX_COVER_PRELOAD = 3;
const COVER_RETRY_SELECTOR = '[data-cover-retry]';
const COVER_IMAGE_TIMEOUT = 25_000;
let coverRetries;

/** Returns whether an address should stay with the cover retry queue instead of fetching on every render or refresh. */
export function coverFailed(url) {
  return coverRetries?.failed(url) || keptCoverMissing(url);
}

/** Draws the existing neutral placeholder, with no caption for the mini covers or decorative artwork. */
function fallbackContent(cls, label) {
  return `${icon('noimage')}${cls.includes('mini') || cls.includes('art') ? '' : `<span>${esc(label)}</span>`}`;
}

/** Draws an async no-referrer cover or a stand-in, optionally eager for the next deck layers. */
export function coverHTML(entry, cls = 'cover', emptyLabel = 'Cover did not load', { eager = false } = {}) {
  const src = coverSrc(entry?.cover);
  if (!src) return `<div class="${cls} dead">${fallbackContent(cls, emptyLabel)}</div>`;
  if (coverFailed(src)) {
    const retry = keptCoverMissing(src) ? '' : ` data-cover-retry="${esc(src)}"`;
    const title = entry?.title ? ` data-title="${esc(entry.title)}"` : '';
    return `<div class="${cls} dead"${retry}${title}>${fallbackContent(cls, entry?.title || emptyLabel)}</div>`;
  }
  // Where the phone can keep covers, the picture gets its address later from wireKeptCovers.
  const from = /^https:/i.test(src) && canKeepCovers() ? `data-kept="${esc(src)}"` : `src="${esc(src)}"`;
  const named = entry?.title ? ` data-title="${esc(entry.title)}"` : '';
  const imgClass = cls.includes('art') ? cls : `${cls} bone`;
  return `<img class="${imgClass}" ${from}${named} width="400" height="600" alt="" draggable="false" loading="${eager ? 'eager' : 'lazy'}" decoding="async" referrerpolicy="no-referrer">`;
}

/** Replaces a broken cover with its placeholder. A retryable address lets the queue restore the image in place. */
export function replaceBrokenCover(img, retryUrl = '') {
  if (!img || img.tagName !== 'IMG') return;
  const art = img.classList.contains('art');
  if (art && !retryUrl) {
    img.remove();
    return;
  }
  if (!art && !img.classList.contains('cover') && !img.classList.contains('mini')) return;
  const cls = img.className.replace(/\bbone\b/g, '').replace(/\s+/g, ' ').trim();
  const fallback = (img.ownerDocument || document).createElement('div');
  fallback.className = `${cls} dead`;
  // A card without artwork shows its title, so it is never an unexplained empty box.
  fallback.innerHTML = fallbackContent(cls, img.dataset?.title || 'Cover did not load');
  if (img.dataset?.title) fallback.dataset.title = img.dataset.title;
  if (retryUrl) fallback.dataset.coverRetry = retryUrl;
  img.replaceWith(fallback);
}

/** Reads a missing-cover status if Resource Timing exposed the most recent image load's response. */
function imageIsGone(src, since = 0) {
  const last = globalThis.performance?.getEntriesByName?.(src, 'resource').at(-1);
  return last?.initiatorType === 'img' && last.startTime >= since && coverIsGone(last.responseStatus);
}

/** Records the original HTTPS address and preserves a placeholder that the retry queue can find after redraws. */
function coverError(img) {
  if (!img || img.tagName !== 'IMG') return;
  const isCover = ['cover', 'mini', 'art'].some((cls) => img.classList.contains(cls));
  if (!isCover) return;
  const src = safeImgSrc(img.dataset?.coverUrl || img.dataset?.kept || img.getAttribute?.('src'));
  const remote = /^https:/i.test(src);
  const permanent = remote && (keptCoverMissing(src) || imageIsGone(img.src));
  replaceBrokenCover(img, remote && !permanent ? src : '');
  if (remote) coverRetries?.fail(src, permanent);
}

/** Decodes one image offscreen with the cover's normal referrer policy and releases the retry slot on timeout. */
function loadRetryImage(root, src) {
  const img = root.createElement('img');
  img.width = 400;
  img.height = 600;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  return new Promise((resolve) => {
    let timer;
    /** Releases the deadline and callbacks once the picture loads or fails. */
    const finish = (result) => {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      resolve(result);
    };
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    timer = setTimeout(() => {
      finish(null);
      img.removeAttribute('src');
    }, COVER_IMAGE_TIMEOUT);
    img.src = src;
  });
}

/** Wires cover placeholders and session retries, and returns a retry-now function for pull-to-refresh. */
export function wireCoverErrors(root = document, limit = () => undefined) {
  const view = root.defaultView || globalThis.window;
  /** True while the app is visible and the browser does not report an offline connection. */
  const ready = () => !root.hidden && (view?.navigator || globalThis.navigator)?.onLine !== false;
  /** Takes a fresh snapshot so removed cards or signed-out screens leave no retry targets behind. */
  const placeholders = () => Array.from(root.querySelectorAll?.(COVER_RETRY_SELECTOR) ?? []);
  const retries = createCoverRetries({
    clock: () => performance.now(),
    schedule: (work, delay) => setTimeout(work, delay),
    cancel: (timer) => clearTimeout(timer),
    ready,
    mounted: () => new Set(placeholders().map((el) => el.dataset.coverRetry)),
    /** Restores all copies of a failed cover, preferring the Android cache when available. */
    async retry(url) {
      /** Checks that another request for this cover would still have somewhere to show the result. */
      const canLoad = () => ready() && placeholders().some((el) => el.dataset.coverRetry === url);
      const kept = await keptCover(url, limit());
      if (keptCoverMissing(url)) return 'permanent';
      if (!canLoad()) return 'failed';
      let img = kept ? await loadRetryImage(root, kept) : null;
      if (!img && canLoad()) {
        const started = performance.now();
        img = await loadRetryImage(root, url);
        if (!img && imageIsGone(url, started)) return 'permanent';
      }
      if (!img) return 'failed';
      let used = false;
      for (const fallback of placeholders()) {
        if (fallback.dataset.coverRetry !== url) continue;
        const copy = used ? img.cloneNode() : img;
        used = true;
        copy.className = fallback.className.replace(/\s+dead$/, '');
        copy.dataset.coverUrl = url;
        if (fallback.dataset.title) copy.dataset.title = fallback.dataset.title;
        fallback.replaceWith(copy);
      }
      return 'loaded';
    },
  });
  coverRetries = retries;
  root.addEventListener('load', (e) => {
    if (e.target?.tagName === 'IMG') e.target.classList?.remove('bone');
  }, true);
  root.addEventListener('error', (e) => coverError(e.target), true);
  root.addEventListener('visibilitychange', retries.wake);
  view?.addEventListener?.('online', retries.wake);
  view?.addEventListener?.('offline', retries.wake);
  if (root.body && typeof MutationObserver === 'function') {
    new MutationObserver((changes) => {
      // Screen redraws and Library chunks can remount placeholders after a refresh or navigation.
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.matches?.(COVER_RETRY_SELECTOR) || node.querySelector?.(COVER_RETRY_SELECTOR)) {
            retries.wake();
            return;
          }
        }
      }
    }).observe(root.body, { childList: true, subtree: true });
  }
  return retries.retryNow;
}

/** Computes vertical distance in px between an IntersectionObserverEntry and the viewport (0 when visible). */
export function viewDistance(entry, fallbackHeight = 915) {
  const r = entry?.boundingClientRect;
  if (!r) return 0;
  const top = entry.rootBounds?.top ?? 0;
  const bottom = entry.rootBounds?.bottom ?? fallbackHeight;
  if (r.bottom < top) return top - r.bottom;
  if (r.top > bottom) return r.top - bottom;
  return 0;
}

/**
 * Gives pictures marked data-kept their kept copy when they come near the screen, loading visible covers first.
 * If keeping fails, the web address is tried, and the usual placeholder appears if that fails too.
 */
export function wireKeptCovers(root = document, limit = () => undefined) {
  if (!canKeepCovers() || typeof IntersectionObserver !== 'function') return;
  const queue = [];
  let preloading = 0;

  /** Resolves and assigns one kept cover src if its element is still mounted. */
  const loadOne = async (target, url, immediate) => {
    try {
      const resolved = await keptCover(url, limit());
      if (target.isConnected === false) return;
      if (keptCoverMissing(url)) { coverError(target); return; }
      if (immediate) {
        target.loading = 'eager';
        if ('fetchPriority' in target) target.fetchPriority = 'high';
      }
      target.src = resolved || url;
    } finally {
      if (!immediate) {
        preloading -= 1;
        pump();
      }
    }
  };

  /** Starts queued near-screen preloads in nearest-to-viewport order up to MAX_COVER_PRELOAD at once. */
  const pump = () => {
    while (preloading < MAX_COVER_PRELOAD && queue.length) {
      const next = queue.shift();
      if (next.target.isConnected === false) continue;
      preloading += 1;
      loadOne(next.target, next.url, false);
    }
  };

  const fallbackHeight = typeof innerHeight === 'number' && innerHeight > 0 ? innerHeight : 915;
  const near = new IntersectionObserver((seen) => {
    const hits = seen.filter((s) => s.isIntersecting).map((s) => ({
      target: s.target,
      dist: viewDistance(s, fallbackHeight),
      top: s.boundingClientRect?.top ?? 0,
    }));
    hits.sort((a, b) => (a.dist - b.dist) || (a.top - b.top));
    for (const item of hits) {
      near.unobserve(item.target);
      const url = item.target.dataset?.kept;
      if (!url) continue;
      if (item.dist === 0) loadOne(item.target, url, true);
      else queue.push({ target: item.target, url, dist: item.dist, top: item.top });
    }
    if (queue.length) {
      queue.sort((a, b) => (a.dist - b.dist) || (a.top - b.top));
      pump();
    }
  }, { rootMargin: COVER_ROOT_MARGIN });

  const watch = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.matches?.('img[data-kept]')) near.observe(node);
    node.querySelectorAll?.('img[data-kept]').forEach((img) => near.observe(img));
  };
  if (root?.body) {
    watch(root.body);
    if (typeof MutationObserver === 'function') {
      new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach(watch)))
        .observe(root.body, { childList: true, subtree: true });
    }
  }
}

/** How many page edges peek out behind the cover: 0, 1, 2 or 3. */
export function leaves(n) {
  return n <= 0 ? 0 : n === 1 ? 1 : n < 100 ? 2 : 3;
}

/** Cover with its unread page edges behind it. */
export function bookHTML(entry, newCount) {
  return `<div class="book" data-n="${leaves(newCount)}"><i class="leaf"></i><i class="leaf"></i><i class="leaf"></i>${coverHTML(entry)}</div>`;
}
