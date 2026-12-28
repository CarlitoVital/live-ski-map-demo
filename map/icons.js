// Map icons: 24 x 24 SVG symbols. The background takes the layer colour (currentColor),
// the pictogram is white. Simple original drawings.
const fork = 'M7 4.5h1v4.2h.8V4.5h1v4.2h.8V4.5h1V10a2.2 2.2 0 0 1-1.6 2.1V19.5H8.6v-7.4A2.2 2.2 0 0 1 7 10z';
const knife = 'M14.2 4.5c1.8.2 3 2.2 3 5.3v3.4h-1.4v6.3h-1.6z';
const cup = 'M5.5 9h10.5v4.2a4.3 4.3 0 0 1-4.3 4.3H9.8a4.3 4.3 0 0 1-4.3-4.3z';

const glyph = {
  food: `<path d="${fork}"/><path d="${knife}"/>`,
  food_mountain: `<path d="${fork}"/><path d="${knife}"/>`,
  cafe: `<path d="${cup}"/><path d="M16 10.2h1.2a2.1 2.1 0 0 1 0 4.2H16" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M5 19h12" stroke="#fff" stroke-width="1.4"/>`,
  train: `<path d="M8 4h8a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 16 17H8a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 8 4zm.2 2.2v4.4h7.6V6.2z" fill-rule="evenodd"/><circle cx="9" cy="14" r="1.1" fill="currentColor"/><circle cx="15" cy="14" r="1.1" fill="currentColor"/><path d="M8.5 17l-2 3M15.5 17l2 3" stroke="#fff" stroke-width="1.6"/>`,
  bus: `<path d="M7 4h10a2 2 0 0 1 2 2v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2zm-.2 3v4.6h10.4V7z" fill-rule="evenodd"/><circle cx="8.3" cy="14.8" r="1.1" fill="currentColor"/><circle cx="15.7" cy="14.8" r="1.1" fill="currentColor"/><path d="M7 18v2M17 18v2" stroke="#fff" stroke-width="1.8"/>`,
  parking: `<path d="M8.5 5h4.3a4 4 0 0 1 0 8H11v6H8.5zm2.5 2.3v3.4h1.7a1.7 1.7 0 0 0 0-3.4z" fill-rule="evenodd"/>`,
  ski_school: `<circle cx="15.5" cy="5.6" r="1.9"/><path d="M14.4 8.3l-4.2 3.2 2.9 2.2-1.6 3.8M10.2 11.5l-2.8-.6M13.8 9.2l3 2.1" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 17.2l14.5 2.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  rental: `<path d="M6.5 9h11l-1 10.5h-9z"/><path d="M9.2 9V7.6a2.8 2.8 0 0 1 5.6 0V9" fill="none" stroke="#fff" stroke-width="1.6"/>`,
  info: `<circle cx="12" cy="6.6" r="1.7"/><path d="M10 10h3.2v6.8H15v1.8H9v-1.8h1.8v-5H10z"/>`,
  toilets: `<text x="12" y="16" font-size="9.5" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">WC</text>`,
  medical: `<path d="M10 5.5h4v4.5h4.5v4H14v4.5h-4V14H5.5v-4H10z"/>`,
  atm: `<text x="12" y="15.4" font-size="7.6" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial, Helvetica, sans-serif">ATM</text>`,
  ev: `<path d="M13.4 3.8L7 13.2h4.3l-1.2 7 6.5-9.6h-4.3z"/>`,
  hotel: `<path d="M7.5 5.5h2.6v5.2h3.8V5.5h2.6v13h-2.6v-5.4h-3.8v5.4H7.5z"/>`,
  viewpoint: `<path d="M3.6 12s3.2-5.4 8.4-5.4 8.4 5.4 8.4 5.4-3.2 5.4-8.4 5.4S3.6 12 3.6 12z"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>`,
  snowpark: `<path d="M12 4l2.2 4.8 5.2.5-3.9 3.5 1.1 5.2L12 15.4 7.4 18l1.1-5.2-3.9-3.5 5.2-.5z"/>`,
};

const background = {
  food_mountain: '<circle cx="12" cy="12" r="11" fill="currentColor" stroke="#fff" stroke-width="1.5"/>',
  peak: '',
  pass: '',
  station: '',
};
const square = '<rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="currentColor" stroke="#fff" stroke-width="1.5"/>';
const circle = '<circle cx="12" cy="12" r="11" fill="currentColor" stroke="#fff" stroke-width="1.5"/>';

const special = {
  peak: '<path d="M12 4.5l8.2 14H3.8z" fill="currentColor" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>',
  pass: '<path d="M8 5c3.5 3.8 3.5 10.2 0 14M16 5c-3.5 3.8-3.5 10.2 0 14" fill="none" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/><path d="M8 5c3.5 3.8 3.5 10.2 0 14M16 5c-3.5 3.8-3.5 10.2 0 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  station: '<circle cx="12" cy="12" r="6.5" fill="currentColor" stroke="#fff" stroke-width="2.4"/>',
};

const round = new Set(['food_mountain', 'cafe', 'info', 'viewpoint', 'medical', 'snowpark', 'ski_school']);

export function iconSprite() {
  const syms = [];
  for (const [id, g] of Object.entries(glyph)) {
    const bg = background[id] ?? (round.has(id) ? circle : square);
    syms.push(`<symbol id="i-${id}" viewBox="0 0 24 24"><g fill="#fff">${bg.replace('fill="currentColor"', 'fill="currentColor"')}${g}</g></symbol>`);
  }
  for (const [id, s] of Object.entries(special)) syms.push(`<symbol id="i-${id}" viewBox="0 0 24 24">${s}</symbol>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="icon-sprite" aria-hidden="true">${syms.join('')}</svg>`;
}

export function iconSvg(id, color, size = 24) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.color = color;
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${id}`);
  svg.appendChild(use);
  return svg;
}
