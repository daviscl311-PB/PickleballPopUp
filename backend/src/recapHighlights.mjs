// Only video-view links are published. Never forward account, pairing or access parameters.
export const maxClips = 6;

export function highlightURL(raw) {
  if (typeof raw !== 'string' || raw.length > 512) return '';
  const value = raw.trim();
  if (!/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9_/?=&-]+$/.test(value)) return '';
  let url;
  try { url = new URL(value); } catch { return ''; }
  const { hostname, pathname, searchParams } = url;
  const watch = /^(www\.|m\.)?youtube\.com$/.test(hostname) && pathname === '/watch';
  for (const [name, param] of searchParams) {
    if (searchParams.getAll(name).length !== 1) return '';
    if (watch && name === 'v') continue;
    // Common tracking tags on copied links are discarded when rebuilding the URL.
    if (name === 'usp' && /^(sharing|drive_link|drivesdk)$/.test(param)) continue;
    if (name === 'si' && /^[a-zA-Z0-9_-]{1,64}$/.test(param)) continue;
    if (name === 'feature' && /^(shared|share|youtu_be)$/.test(param)) continue;
    return '';
  }
  if (hostname === 'drive.google.com') {
    const file = /^\/file\/d\/([a-zA-Z0-9_-]{10,128})\/view\/?$/.exec(pathname);
    return file ? 'https://drive.google.com/file/d/'+file[1]+'/view' : '';
  }
  const video = watch ? searchParams.get('v') :
    hostname === 'youtu.be' ? /^\/([a-zA-Z0-9_-]+)\/?$/.exec(pathname)?.[1] :
    /^(www\.|m\.)?youtube\.com$/.test(hostname) ? /^\/shorts\/([a-zA-Z0-9_-]+)\/?$/.exec(pathname)?.[1] : '';
  return video && /^[a-zA-Z0-9_-]{11}$/.test(video) ? 'https://www.youtube.com/watch?v='+video : '';
}

export function cleanHighlights(raw = []) {
  if (!Array.isArray(raw) || raw.length > maxClips) throw Error('Check the number of highlight clips.');
  const links = raw.map(highlightURL);
  if (links.some(url=>!url)) throw Error('Use a Google Drive file or YouTube video link. Remove private links and access keys.');
  if (new Set(links).size !== links.length) throw Error('Remove duplicate highlights.');
  return links;
}

export function publishedHighlights(review, scores) {
  if (review?.state !== 'approved' || review.scores !== scores) return [];
  try { return cleanHighlights(review.copy?.highlightLinks); }
  catch { return []; } // A damaged optional link must never hide a score recap.
}
