import { store } from './state.js';

export const CURSOR_STYLES = [
  ['arrow', 'Arrow'],
  ['plane', 'Paper plane'],
  ['pencil', 'Pencil'],
  ['spoon', 'Spoon'],
  ['cake', 'Tiramisu'],
  ['pusheen', 'Pusheen'],
  ['korilakkuma', 'Korilakkuma']
];

export function myCursorStyle() {
  return CURSOR_STYLES.some(([k]) => k === store.settings.cursorStyle) ? store.settings.cursorStyle : 'arrow';
}

export function cursorSvg(style, c, size = 24) {
  const K = '#4A2E1E';
  const S = `stroke="${K}" stroke-width="2" stroke-linejoin="round"`;
  let body;
  if (style === 'plane') {
    body = `<path d="M2 2L22 9.5 13 12.5 9.5 22z" fill="${c}" ${S}/><path d="M2 2L13 12.5" fill="none" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`;
  } else if (style === 'pencil') {
    body = `<path d="M10 4.8L21.6 16.4 16.4 21.6 4.8 10z" fill="${c}" ${S}/><path d="M21.6 16.4l1.4 1.4a1.6 1.6 0 010 2.3l-2.9 2.9a1.6 1.6 0 01-2.3 0L16.4 21.6z" fill="#F4A6B7" ${S}/><path d="M2 2L10 4.8 4.8 10z" fill="#F5D9B0" ${S}/><path d="M2 2l3.1 1.1L3.1 5.1z" fill="${K}"/>`;
  } else if (style === 'spoon') {
    body = `<path d="M10.5 10.5L21 21" stroke="${K}" stroke-width="5.4" stroke-linecap="round"/><path d="M10.5 10.5L21 21" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><ellipse cx="6.6" cy="6.6" rx="6" ry="4.1" transform="rotate(45 6.6 6.6)" fill="${c}" ${S}/><ellipse cx="5.8" cy="5.8" rx="2.4" ry="1.3" transform="rotate(45 5.8 5.8)" fill="#fff" opacity=".55"/>`;
  } else if (style === 'cake') {
    body = `<path d="M2 2L21.5 10.5 10.5 21.5z" fill="#E9B977" ${S}/><path d="M15.6 7.9L7.9 15.6" stroke="#FFF4E0" stroke-width="3.2"/><path d="M19.2 9.5L9.5 19.2" stroke="#7A4B32" stroke-width="3"/><path d="M2 2L21.5 10.5 10.5 21.5z" fill="none" ${S}/><circle cx="17.6" cy="17.6" r="2.6" fill="${c}" ${S}/>`;
  } else if (style === 'pusheen') {
    body = `
      <path d="M1.5 1.5Q5.2 1.8 6.8 3.6Q5.8 6.2 3.2 6.6Q1.6 4.8 1.5 1.5Z" fill="#FFA8B8" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <rect x="2.6" y="18.2" width="19.6" height="4.2" rx="1.2" fill="#FFA8B8" stroke="${K}" stroke-width="1.4"/>
      <rect x="4.0" y="17.6" width="16.8" height="2.6" rx="0.6" fill="${K}"/>
      <path d="M4.2 17.5C3.6 14.0 3.8 11.4 4.5 10.4L5.2 7.6L7.0 9.2Q7.8 9.0 8.6 9.2L9.8 7.6L11.0 9.2C14.2 8.2 21.2 8.8 21.4 13.0L21.4 17.5Q21.2 19.6 18.0 19.6L6.8 19.6Q4.2 19.6 4.2 17.5Z" fill="#A59B92" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M7.6 9.2L7.6 10.4M8.7 9.2L8.7 10.4" stroke="#5E524B" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M13.5 9.1L14.2 10.9M15.6 9.1L16.2 10.9M17.7 9.6L18.1 11.2" stroke="#5E524B" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M5.6 12.6L6.9 12.6M9.4 12.6L10.7 12.6" stroke="${K}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M7.5 12.8Q7.8 13.4 8.15 12.7Q8.5 13.4 8.8 12.8" fill="none" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M4.2 12.0L2.3 11.8M4.2 13.2L2.3 13.4M11.6 12.0L13.5 11.8M11.6 13.2L13.5 13.4" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M19.8 17.6Q18.2 18.2 14.0 18.8Q13.2 19.3 13.8 19.8Q18.0 20.2 20.4 19.0" fill="#A59B92" stroke="${K}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M15.4 18.7L15.6 19.9M17.2 18.4L17.5 19.7M19.0 18.0L19.4 19.3" stroke="#5E524B" stroke-width="1.1" stroke-linecap="round"/>`;
  } else if (style === 'korilakkuma') {
    body = `
      <path d="M3.8 3.8Q3.3 2.9 4.5 3.4L7.8 6.4L6.7 7.6Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M4.8 5.2Q4.2 4.4 5.4 4.7L8.4 7.4L7.3 8.5Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <circle cx="11.4" cy="4.0" r="2.2" fill="#F8E9CE" stroke="${K}" stroke-width="1.4"/><circle cx="11.4" cy="4.0" r="1.25" fill="#F49AC1"/>
      <circle cx="4.8" cy="9.4" r="2.2" fill="#F8E9CE" stroke="${K}" stroke-width="1.4"/><circle cx="4.8" cy="9.4" r="1.25" fill="#F49AC1"/>
      <circle cx="20.6" cy="12.6" r="1.25" fill="#F8E9CE" stroke="${K}" stroke-width="1.3"/>
      <path d="M12.2 7.8L19.8 13.0Q22.4 15.2 20.0 17.8L18.8 19.0Q17.6 20.0 16.4 19.0Q15.2 20.8 12.8 19.0L7.8 12.2Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.5" stroke-linejoin="round"/>
      <ellipse cx="15.8" cy="15.8" rx="3.0" ry="2.5" transform="rotate(-40 15.8 15.8)" fill="#fff"/>
      <circle cx="13.4" cy="13.4" r="1.55" fill="#C83E3B" stroke="${K}" stroke-width="1.1"/>
      <circle cx="12.9" cy="13.0" r="0.28" fill="${K}"/><circle cx="13.9" cy="13.0" r="0.28" fill="${K}"/>
      <circle cx="12.9" cy="13.8" r="0.28" fill="${K}"/><circle cx="13.9" cy="13.8" r="0.28" fill="${K}"/>
      <ellipse cx="9.4" cy="9.2" rx="5.2" ry="4.5" transform="rotate(-35 9.4 9.2)" fill="#F8E9CE" stroke="${K}" stroke-width="1.5"/>
      <circle cx="7.2" cy="9.6" r="0.85" fill="${K}"/><circle cx="10.6" cy="7.6" r="0.85" fill="${K}"/>
      <ellipse cx="9.6" cy="9.8" rx="1.8" ry="1.3" transform="rotate(-35 9.6 9.8)" fill="#fff"/>
      <circle cx="9.4" cy="9.2" r="0.55" fill="${K}"/>
      <path d="M8.9 9.7c.2.45.7.35.85 0 .2.35.7.25.8-.2" fill="none" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M18.6 20.4L21.4 22.8M20.6 19.2L22.8 21.2M14.2 20.8L16.0 22.2" stroke="${K}" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M2.2 0.3L2.9 1.6 4.2 2.2 2.9 2.9 2.2 4.2 1.6 2.9 0.3 2.2 1.6 1.6z" fill="#DCE65E" stroke="${K}" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M0.3 0.7L0.9 1.2M4.1 0.4L3.7 1.1M0.5 4.0L1.2 3.6" stroke="${K}" stroke-width="0.85" stroke-linecap="round"/>`;
  } else {
    body = `<path d="M2 2l15 8.2-6.6 1.6L7 18.5z" fill="${c}" ${S}/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" style="overflow:visible">${body}</svg>`;
}