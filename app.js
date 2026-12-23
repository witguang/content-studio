/* 内容工作台（GitHub Pages 版）
 * 没有后端：读走 GitHub Contents API，写是把提交直接打到仓库的 main 分支，
 * 剩下的构建和部署交给你已有的 GitHub Actions。
 */

const API = 'https://api.github.com';
const CFG_KEY = 'studio-config-v1';
const TOKEN_KEY = 'studio-token-v1';
const DEFAULT_CFG = { owner: 'witguang', repo: 'website', branch: 'main' };
const SITE_URL = 'https://www.witguang.com';

const KINDS = ['一句话', '一段话', '小故事'];
const STATUS = ['进行中', '已上线', '维护中', '归档'];
const POST_ORDER = ['title', 'description', 'pubDate', 'updatedDate', 'tags', 'draft'];
const NOTE_ORDER = ['date', 'kind', 'title', 'tags', 'draft'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]),
  );

const S = {
  cfg: loadCfg(),
  token: sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '',
  posts: [],
  notes: [],
  projects: [],
  projectSha: '',
  images: new Set(),
  commits: [],
  run: null,
  view: 'overview',
  editor: null,
  check: null,
  loaded: false,
  error: '',
  pollTimer: null,
};

/* ------------------------------------------------------------------ 配置 */

function loadCfg() {
  try {
    return { ...DEFAULT_CFG, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_CFG };
  }
}

function saveCfg(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

function rememberToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

/* ------------------------------------------------------------------ 工具 */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function today() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function plainText(body) {
  return String(body ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text) {
  const source = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ');
  const cjk = (source.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const latin = source
    .replace(/[\u4e00-\u9fa5]/g, ' ')
    .split(/\s+/)
    .filter((word) => /\w/.test(word)).length;
  return cjk + latin;
}

function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function b64decode(value) {
  const binary = atob(String(value).replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ------------------------------------------------------------ frontmatter */

const KEY_RE = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/;

function unquote(raw) {
  const s = String(raw ?? '').trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

function splitList(inner) {
  const items = [];
  let buffer = '';
  let quote = null;
  for (const ch of inner) {
    if (quote) {
      buffer += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      buffer += ch;
      continue;
    }
    if (ch === ',') {
      items.push(buffer);
      buffer = '';
      continue;
    }
    buffer += ch;
  }
  if (buffer.trim() !== '') items.push(buffer);
  return items.map(unquote).filter((item) => item !== '');
}

function parseValue(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return '';
  if (s === '[]') return [];
  if (s.startsWith('[') && s.endsWith(']')) return splitList(s.slice(1, -1));
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  return unquote(s);
}

function parseBlock(block) {
  const data = {};
  const lines = block.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = KEY_RE.exec(line);
    if (!match) continue;
    if (match[2].trim() === '') {
      const items = [];
      while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
        i += 1;
        items.push(unquote(lines[i].replace(/^\s*-\s+/, '')));
      }
      data[match[1]] = items;
    } else {
      data[match[1]] = parseValue(match[2]);
    }
  }
  return data;
}

function parseFrontmatter(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const start = /^---\r?\n/.exec(source);
  if (!start) return { data: {}, body: source };
  const rest = source.slice(start[0].length);
  const end = /\r?\n---\r?\n?/.exec(rest);
  if (!end) return { data: {}, body: source };
  return {
    data: parseBlock(rest.slice(0, end.index)),
    body: rest.slice(end.index + end[0].length).replace(/^\r?\n/, ''),
  };
}

const NEEDS_QUOTE = /[:#[\]{}&*!|>'"%@`,]/;

function quote(value) {
  const s = String(value ?? '');
  if (s === '') return "''";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (!NEEDS_QUOTE.test(s) && !/^\s|\s$/.test(s)) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

function stringifyFrontmatter(data, order) {
  const lines = [];
  const write = (key) => {
    const value = data[key];
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.map(quote).join(', ')}]`);
      return;
    }
    if (typeof value === 'boolean') {
      lines.push(`${key}: ${value ? 'true' : 'false'}`);
      return;
    }
    lines.push(`${key}: ${quote(value)}`);
  };
  const ordered = order.filter((key) => key in data);
  for (const key of ordered) write(key);
  for (const key of Object.keys(data)) {
    if (ordered.includes(key)) continue;
    const value = data[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && !value.length) continue;
    if (typeof value === 'string' && !value) continue;
    write(key);
  }
  return lines.join('\n');
}

function buildDocument(order, data, body) {
  return `---\n${stringifyFrontmatter(data, order)}\n---\n\n${String(body ?? '').replace(/\s+$/, '')}\n`;
}

/* -------------------------------------------------------------- projects.ts */

function unescapeJs(ch) {
  const map = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };
  return map[ch] ?? ch;
}

/** 解析 TS 里的对象/数组字面量（不用 eval）。 */
function parseJsValue(src, pos) {
  const skip = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  };
  skip();
  const ch = src[pos];

  if (ch === '[') {
    pos += 1;
    const items = [];
    for (;;) {
      skip();
      if (src[pos] === ']') {
        pos += 1;
        break;
      }
      if (src[pos] === ',') {
        pos += 1;
        continue;
      }
      const item = parseJsValue(src, pos);
      items.push(item.value);
      pos = item.pos;
      skip();
      if (src[pos] === ',') pos += 1;
    }
    return { value: items, pos };
  }

  if (ch === '{') {
    pos += 1;
    const obj = {};
    for (;;) {
      skip();
      if (src[pos] === '}') {
        pos += 1;
        break;
      }
      if (src[pos] === ',') {
        pos += 1;
        continue;
      }
      const key = parseJsValue(src, pos);
      pos = key.pos;
      skip();
      if (src[pos] === ':') pos += 1;
      const value = parseJsValue(src, pos);
      pos = value.pos;
      obj[String(key.value)] = value.value;
      skip();
      if (src[pos] === ',') pos += 1;
    }
    return { value: obj, pos };
  }

  if (ch === "'" || ch === '"') {
    const endQuote = ch;
    pos += 1;
    let out = '';
    while (pos < src.length) {
      const c = src[pos];
      if (c === '\\') {
        out += unescapeJs(src[pos + 1]);
        pos += 2;
        continue;
      }
      if (c === endQuote) {
        pos += 1;
        break;
      }
      out += c;
      pos += 1;
    }
    return { value: out, pos };
  }

  const start = pos;
  while (pos < src.length && !/[\s,:[\]{}]/.test(src[pos])) pos += 1;
  const raw = src.slice(start, pos);
  if (raw === 'true') return { value: true, pos };
  if (raw === 'false') return { value: false, pos };
  if (raw === 'null') return { value: null, pos };
  if (/^-?\d+(\.\d+)?$/.test(raw)) return { value: Number(raw), pos };
  return { value: raw, pos };
}

function parseProjects(text) {
  const marker = 'export const projects';
  const markerAt = text.indexOf(marker);
  if (markerAt < 0) throw new Error('projects.ts 结构不认识：找不到 export const projects');
  // 注意别抓到类型注解里的 Project[]，先定位 `=`，再从它后面找数组
  const equals = text.indexOf('=', markerAt);
  if (equals < 0) throw new Error('projects.ts 结构不认识：找不到赋值');
  const bracket = text.indexOf('[', equals + 1);
  if (bracket < 0) throw new Error('projects.ts 结构不认识：找不到数组起点');
  const parsed = parseJsValue(text, bracket);
  return { projects: Array.isArray(parsed.value) ? parsed.value : [], prefix: text.slice(0, markerAt) };
}

function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6);
    width += wide ? 2 : 1;
  }
  return width;
}

function tsString(value) {
  return `'${String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, '\\n')}'`;
}

function tsField(indent, key, value) {
  const line = `${indent}${key}: ${value},`;
  return displayWidth(line) <= 80 ? line : `${indent}${key}:\n${indent}  ${value},`;
}

function formatProject(project) {
  const lines = [
    '  {',
    tsField('    ', 'name', tsString(project.name)),
    tsField('    ', 'summary', tsString(project.summary)),
    `    stack: [${(project.stack ?? []).map(tsString).join(', ')}],`,
    `    status: ${tsString(project.status)},`,
  ];
  if (project.featured) lines.push('    featured: true,');
  if (project.links?.length) {
    lines.push('    links: [');
    for (const link of project.links) {
      lines.push(`      { label: ${tsString(link.label)}, href: ${tsString(link.href)} },`);
    }
    lines.push('    ],');
  }
  lines.push('  },');
  return lines.join('\n');
}

function buildProjectsSource(prefix, projects) {
  const body = projects.length
    ? `export const projects: Project[] = [\n${projects.map(formatProject).join('\n')}\n];\n`
    : 'export const projects: Project[] = [];\n';
  return `${prefix.replace(/\s+$/, '')}\n\n${body}`;
}

/* ------------------------------------------------------------------ GitHub */

function repoPath(path) {
  return `/repos/${S.cfg.owner}/${S.cfg.repo}/contents/${encodeURI(path)}`;
}

async function gh(path, { method = 'GET', body } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const error = new Error(data?.message || `HTTP ${res.status}`);
    error.status = res.status;
    error.rateLimited = res.status === 403 && /rate limit/i.test(error.message);
    throw error;
  }
  return data;
}

async function fetchDir(path) {
  try {
    const list = await gh(`${repoPath(path)}?ref=${encodeURIComponent(S.cfg.branch)}`);
    return Array.isArray(list) ? list : [];
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }
}

async function fetchFile(path) {
  const data = await gh(`${repoPath(path)}?ref=${encodeURIComponent(S.cfg.branch)}`);
  if (!data?.content) throw new Error(`读不到 ${path}`);
  return { text: b64decode(data.content), sha: data.sha, path: data.path };
}

/* ------------------------------------------------------------------ 载入 */

function toPost(file) {
  const { data, body } = parseFrontmatter(file.text);
  const slug = file.path.split('/').pop().replace(/\.md$/, '');
  return {
    kind: 'post',
    slug,
    sha: file.sha,
    path: file.path,
    data,
    body,
    title: String(data.title ?? '').trim() || slug,
    description: String(data.description ?? '').trim(),
    pubDate: String(data.pubDate ?? '').slice(0, 10),
    updatedDate: String(data.updatedDate ?? '').slice(0, 10),
    tags: Array.isArray(data.tags) ? data.tags : [],
    draft: data.draft === true,
    words: countWords(body),
  };
}

function toNote(file) {
  const { data, body } = parseFrontmatter(file.text);
  const slug = file.path.split('/').pop().replace(/\.md$/, '');
  return {
    kind: 'note',
    slug,
    sha: file.sha,
    path: file.path,
    data,
    body,
    title: String(data.title ?? '').trim(),
    date: String(data.date ?? '').slice(0, 10),
    kindLabel: String(data.kind ?? '').trim() || '一段话',
    tags: Array.isArray(data.tags) ? data.tags : [],
    draft: data.draft === true,
    excerpt: plainText(body).slice(0, 80),
    chars: plainText(body).length,
  };
}

async function loadAll() {
  setBusy('读取仓库…');
  try {
    const [blog, notes] = await Promise.all([
      fetchDir('src/content/blog'),
      fetchDir('src/content/notes'),
    ]);

    const blogFiles = blog.filter((item) => item.name.endsWith('.md'));
    const noteFiles = notes.filter((item) => item.name.endsWith('.md'));

    const [postFiles, noteFilesData, projectsFile] = await Promise.all([
      Promise.all(blogFiles.map((item) => fetchFile(item.path))),
      Promise.all(noteFiles.map((item) => fetchFile(item.path))),
      fetchFile('src/data/projects.ts'),
    ]);

    S.posts = postFiles.map(toPost).sort((a, b) => b.pubDate.localeCompare(a.pubDate));
    S.notes = noteFilesData.map(toNote).sort((a, b) => b.date.localeCompare(a.date));

    const parsed = parseProjects(projectsFile.text);
    S.projects = parsed.projects;
    S.projectSha = projectsFile.sha;
    S.projectsPrefix = parsed.prefix;

    S.images = await loadImages();

    S.commits = await fetchCommits();
    S.run = await fetchLatestRun();
    S.loaded = true;
    S.error = '';

    render();
  } catch (error) {
    S.loaded = false;
    S.error = error.message;
    render();
  }
}

async function fetchCommits() {
  try {
    const list = await gh(
      `/repos/${S.cfg.owner}/${S.cfg.repo}/commits?sha=${encodeURIComponent(S.cfg.branch)}&per_page=5`,
    );
    return (Array.isArray(list) ? list : []).map((item) => ({
      sha: String(item.sha).slice(0, 7),
      date: formatTime(item.commit?.author?.date),
      message: String(item.commit?.message ?? '').split('\n')[0],
    }));
  } catch {
    return [];
  }
}

/** 一次 tree 请求拿到 public/images 下的全部文件，避免目录不存在时的 404。 */
async function loadImages() {
  try {
    const tree = await gh(
      `/repos/${S.cfg.owner}/${S.cfg.repo}/git/trees/${encodeURIComponent(S.cfg.branch)}?recursive=1`,
    );
    const prefix = 'public/images/';
    return new Set(
      (tree?.tree ?? [])
        .filter((item) => item.type === 'blob' && item.path.startsWith(prefix))
        .map((item) => item.path.slice(prefix.length)),
    );
  } catch {
    return new Set();
  }
}

async function fetchLatestRun() {
  try {
    const data = await gh(
      `/repos/${S.cfg.owner}/${S.cfg.repo}/actions/runs?branch=${encodeURIComponent(S.cfg.branch)}&per_page=1`,
    );
    const run = data?.workflow_runs?.[0];
    if (!run) return null;
    return {
      status: run.status,
      conclusion: run.conclusion,
      htmlUrl: run.html_url,
      title: run.display_title,
      createdAt: formatTime(run.created_at),
      sha: String(run.head_sha ?? '').slice(0, 7),
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ 写入 */

async function commitFile(path, content, message, { sha, remove } = {}) {
  if (!S.token) throw new Error('写操作需要 GitHub token：点右上角「设置」填一个');
  const body = { message, branch: S.cfg.branch };
  if (remove) {
    if (!sha) throw new Error('缺少文件 sha，刷新后再试');
    body.sha = sha;
    return gh(repoPath(path), { method: 'DELETE', body });
  }
  body.content = b64encode(content);
  if (sha) body.sha = sha;
  return gh(repoPath(path), { method: 'PUT', body });
}

async function saveContent(kind, values) {
  const isPost = kind === 'post';
  const path = `src/content/${isPost ? 'blog' : 'notes'}/${values.slug}.md`;
  const doc = buildDocument(isPost ? POST_ORDER : NOTE_ORDER, values.data, values.body);
  const original = findItem(kind, values.originalSlug);

  await commitFile(path, doc, values.message, { sha: original?.sha });

  if (original && values.originalSlug !== values.slug) {
    await commitFile(original.path, '', `内容：重命名${isPost ? '文章' : '想法'} ${values.originalSlug} → ${values.slug}`, {
      sha: original.sha,
      remove: true,
    });
  }

  await afterCommit();
  return path;
}

async function deleteContent(item) {
  await commitFile(item.path, '', `内容：删除${item.kind === 'post' ? '文章' : '想法'} ${item.slug}`, {
    sha: item.sha,
    remove: true,
  });
  await afterCommit();
}

async function saveProjects(projects) {
  const source = buildProjectsSource(S.projectsPrefix, projects);
  await commitFile('src/data/projects.ts', source, '内容：更新项目列表', { sha: S.projectSha });
  await afterCommit();
}

async function afterCommit() {
  await loadAll();
  toast('已提交，等待 Actions 构建', 'ok');
  pollRun();
}

function pollRun(attempt = 0) {
  if (S.pollTimer) clearTimeout(S.pollTimer);
  S.pollTimer = setTimeout(async () => {
    S.run = await fetchLatestRun();
    render();
    if (S.run && S.run.status !== 'completed' && attempt < 18) pollRun(attempt + 1);
    if (S.run?.status === 'completed') {
      toast(S.run.conclusion === 'success' ? '部署完成，线上已更新' : '构建失败，去看 Actions', S.run.conclusion === 'success' ? 'ok' : 'error');
    }
  }, attempt === 0 ? 4000 : 10_000);
}

/* ------------------------------------------------------------------ 视图 */

function render() {
  renderChips();
  renderNav();

  const main = $('#main');
  if (S.editor) {
    main.innerHTML = editorHTML();
    updateWordCount();
    return;
  }

  if (!S.loaded) {
    main.innerHTML = S.error ? errorHTML() : '<p class="muted">载入中…</p>';
    return;
  }

  switch (S.view) {
    case 'posts':
      main.innerHTML = listHTML('post');
      break;
    case 'notes':
      main.innerHTML = listHTML('note');
      break;
    case 'projects':
      main.innerHTML = projectsHTML();
      break;
    case 'check':
      main.innerHTML = checkHTML();
      break;
    case 'prompt':
      main.innerHTML = promptHTML();
      break;
    default:
      main.innerHTML = overviewHTML();
  }
}

function renderChips() {
  const chips = [];
  const { owner, repo, branch } = S.cfg;
  chips.push(`<span class="chip"><span class="muted">仓库</span> ${esc(owner)}/${esc(repo)}</span>`);
  chips.push(`<span class="chip"><span class="muted">分支</span> ${esc(branch)}</span>`);
  chips.push(
    S.token
      ? '<span class="chip ok">可编辑</span>'
      : '<span class="chip warn">只读</span>',
  );
  if (S.run) {
    const label =
      S.run.status !== 'completed'
        ? '部署中…'
        : S.run.conclusion === 'success'
          ? '部署正常'
          : '部署失败';
    chips.push(`<span class="chip ${S.run.status === 'completed' && S.run.conclusion === 'success' ? 'ok' : 'warn'}">${label}</span>`);
  }
  $('#chips').innerHTML = chips.join('');
}

function renderNav() {
  const items = [
    { id: 'overview', label: '总览' },
    { id: 'posts', label: '文章', count: S.posts.length },
    { id: 'notes', label: '想法', count: S.notes.length },
    { id: 'projects', label: '项目', count: S.projects.length },
    { id: 'check', label: '体检' },
    { id: 'prompt', label: '提示词' },
  ];
  $('#nav').innerHTML = items
    .map(
      (item) => `
      <button class="nav-item ${S.view === item.id && !S.editor ? 'active' : ''}" data-view="${item.id}">
        <span>${item.label}</span>
        ${item.count !== undefined ? `<span class="count">${item.count}</span>` : ''}
      </button>`,
    )
    .join('') +
    `<div class="nav-foot">
      <a class="btn ghost tiny" href="${SITE_URL}" target="_blank" rel="noreferrer">线上站点</a>
      <a class="btn ghost tiny" href="https://github.com/${esc(S.cfg.owner)}/${esc(S.cfg.repo)}" target="_blank" rel="noreferrer">仓库</a>
    </div>`;
}

function errorHTML() {
  const rate = /rate limit/i.test(S.error);
  return `<section class="card">
    <h1>读不到仓库</h1>
    <p class="muted">${esc(S.error)}</p>
    ${
      rate
        ? '<p class="muted small">未登录的 GitHub API 每小时只有 60 次请求。填一个 token 就能提高上限，也能编辑内容。</p>'
        : '<p class="muted small">检查仓库名、分支，或者网络。</p>'
    }
    <div class="row-actions" style="justify-content:flex-start;margin-top:12px">
      <button class="btn primary" data-action="settings">打开设置</button>
      <button class="btn" data-action="reload">重试</button>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 总览 */

function overviewHTML() {
  const words = S.posts.reduce((sum, post) => sum + post.words, 0);
  const drafts = S.posts.filter((post) => post.draft).length;
  const noteDrafts = S.notes.filter((note) => note.draft).length;
  const latestPost = S.posts.find((post) => !post.draft);

  return `
    <section class="page-head">
      <div>
        <h1>总览</h1>
        <p class="muted">所有改动都是一次提交，构建和部署交给 Actions。</p>
      </div>
      <div class="row-actions">
        <button class="btn" data-action="new" data-kind="post">写文章</button>
        <button class="btn" data-action="new" data-kind="note">记想法</button>
      </div>
    </section>

    <div class="stats">
      ${stat('文章', S.posts.length, drafts ? `${drafts} 篇草稿` : '全部已发布')}
      ${stat('想法', S.notes.length, noteDrafts ? `${noteDrafts} 条草稿` : '全部已发布')}
      ${stat('项目', S.projects.length, 'projects.ts')}
      ${stat('字数', words.toLocaleString('zh-CN'), '文章正文合计')}
    </div>

    <div class="grid-2">
      <section class="card">
        <header class="card-head"><h2>仓库</h2>
          <a class="btn tiny" href="https://github.com/${esc(S.cfg.owner)}/${esc(S.cfg.repo)}/actions" target="_blank" rel="noreferrer">Actions</a>
        </header>
        <div class="vrow"><span class="muted">地址</span><code>${esc(S.cfg.owner)}/${esc(S.cfg.repo)}</code><span></span></div>
        <div class="vrow"><span class="muted">分支</span><code>${esc(S.cfg.branch)}</code><span></span></div>
        <div class="vrow"><span class="muted">权限</span><code>${S.token ? '可读写' : '只读'}</code>
          <span class="small ${S.token ? 'ok-text' : 'warn-text'}">${S.token ? 'token 已保存' : '没有 token'}</span></div>
        <div class="vrow"><span class="muted">最近发布</span><code>${S.run ? esc(S.run.sha) : '—'}</code>
          <span class="small ${S.run?.conclusion === 'success' ? 'ok-text' : 'warn-text'}">${S.run ? (S.run.status === 'completed' ? S.run.conclusion : '构建中') : '未知'}</span></div>
      </section>

      <section class="card">
        <header class="card-head"><h2>最近提交</h2></header>
        <ol class="commits">
          ${S.commits.map((item) => `<li><code>${esc(item.sha)}</code><span class="muted small">${esc(item.date)}</span><span>${esc(item.message)}</span></li>`).join('') || '<li class="muted">读不到提交记录</li>'}
        </ol>
      </section>
    </div>

    <div class="grid-2">
      <section class="card">
        <header class="card-head"><h2>内容状态</h2></header>
        <ul class="commits">
          ${latestPost ? `<li><span class="badge live">最新文章</span><span>${esc(latestPost.title)}</span></li>` : ''}
          ${S.posts.filter((post) => post.draft).map((post) => `<li><span class="badge draft">草稿</span><span>${esc(post.title)}</span></li>`).join('')}
          ${S.notes.slice(0, 3).map((note) => `<li><span class="badge note">想法</span><span>${esc(note.title || note.excerpt || note.slug)}</span></li>`).join('')}
        </ul>
      </section>

      <section class="card">
        <header class="card-head"><h2>怎么用</h2></header>
        <ol class="howto">
          <li>文章和想法直接在这里改，保存即提交；</li>
          <li>提交后 Actions 自动构建，约一分钟上线；</li>
          <li>「体检」查死链和放太久的草稿；</li>
          <li>「提示词」可以复制给任意 Agent，在别的电脑上重搭一个本地版。</li>
        </ol>
      </section>
    </div>`;
}

function stat(label, value, hint) {
  return `<div class="card stat"><span class="muted small">${label}</span><strong>${value}</strong><span class="muted small">${esc(hint)}</span></div>`;
}

/* ------------------------------------------------------------------ 列表 */

function listHTML(kind) {
  const items = kind === 'post' ? S.posts : S.notes;
  const isPost = kind === 'post';
  return `
    <section class="page-head">
      <div>
        <h1>${isPost ? '文章' : '想法'} <span class="muted">${items.length}</span></h1>
        <p class="muted">${isPost ? '文件名决定网址；草稿不会发布。' : '短内容，排在 /notes/ 一条时间线上。'}</p>
      </div>
      <div class="row-actions">
        <button class="btn primary" data-action="new" data-kind="${kind}">${isPost ? '新建文章' : '记一条'}</button>
      </div>
    </section>
    <div class="card list">
      ${items.map((item) => rowHTML(item)).join('') || '<p class="empty muted">还没有内容。</p>'}
    </div>`;
}

function rowHTML(item) {
  const isPost = item.kind === 'post';
  const title = isPost ? item.title : item.title || item.excerpt || item.slug;
  const meta = isPost
    ? `${item.pubDate} · ${item.words} 字 · ${item.tags.join(' / ') || '无标签'}`
    : `${item.date} · ${item.kindLabel} · ${item.chars} 字 · ${item.tags.join(' / ') || '无标签'}`;
  const href = isPost ? `/blog/${item.slug}/` : `/notes/#${item.slug}`;

  return `
    <article class="row ${item.draft ? 'is-draft' : ''}">
      <div class="row-main">
        <button class="link" data-action="edit" data-kind="${item.kind}" data-slug="${esc(item.slug)}">${esc(title)}</button>
        <div class="meta">${esc(meta)}</div>
      </div>
      <div>${item.draft ? '<span class="badge draft">草稿</span>' : '<span class="badge live">已发布</span>'}</div>
      <div class="row-actions">
        ${item.draft ? '' : `<a class="btn tiny" href="${SITE_URL}${href}" target="_blank" rel="noreferrer">看线上</a>`}
        <button class="btn tiny danger" data-action="delete" data-kind="${item.kind}" data-slug="${esc(item.slug)}">删除</button>
      </div>
    </article>`;
}

/* ------------------------------------------------------------------ 项目 */

function projectsHTML() {
  return `
    <section class="page-head">
      <div><h1>项目 <span class="muted">${S.projects.length}</span></h1>
        <p class="muted">写回 <code>src/data/projects.ts</code>，格式和原文一致。</p></div>
      <div class="row-actions">
        <button class="btn" data-action="project-add">添加一个</button>
        <button class="btn primary" data-action="project-save">保存全部</button>
      </div>
    </section>
    <div class="projects">
      ${S.projects.map((project, index) => projectCard(project, index)).join('') || '<p class="empty muted">还没有项目。</p>'}
    </div>`;
}

function projectCard(project, index) {
  const links = (project.links ?? []).map((link) => `${link.label}|${link.href}`).join('\n');
  return `
    <section class="card project" data-index="${index}">
      <header class="project-head">
        <input data-field="name" value="${esc(project.name ?? '')}" placeholder="项目名" />
        <button class="btn tiny danger" data-action="project-remove" data-index="${index}">删除</button>
      </header>
      <label>一句话简介
        <textarea data-field="summary" rows="2">${esc(project.summary ?? '')}</textarea>
      </label>
      <div class="inline">
        <label>状态
          <select data-field="status">
            ${STATUS.map((status) => `<option ${project.status === status ? 'selected' : ''}>${status}</option>`).join('')}
          </select>
        </label>
        <label>技术栈（逗号分隔）
          <input data-field="stack" value="${esc((project.stack ?? []).join(', '))}" />
        </label>
        <label class="check"><input type="checkbox" data-field="featured" ${project.featured ? 'checked' : ''} /> 主页精选</label>
      </div>
      <label>链接（每行 <code>文字|网址</code>）
        <textarea data-field="links" rows="2">${esc(links)}</textarea>
      </label>
    </section>`;
}

function collectProjects() {
  return $$('.project').map((card) => {
    const field = (name) => card.querySelector(`[data-field="${name}"]`);
    const links = field('links')
      .value.split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [label, href] = line.split('|').map((part) => part.trim());
        return { label, href };
      })
      .filter((link) => link.label && link.href);

    return {
      name: field('name').value.trim(),
      summary: field('summary').value.trim(),
      stack: field('stack').value.split(/[,，]/).map((part) => part.trim()).filter(Boolean),
      status: field('status').value,
      featured: field('featured').checked,
      ...(links.length ? { links } : {}),
    };
  });
}

/* ------------------------------------------------------------------ 编辑器 */

function findItem(kind, slug) {
  const list = kind === 'post' ? S.posts : S.notes;
  return list.find((item) => item.slug === slug) ?? null;
}

function openEditor(kind, slug) {
  const item = slug ? findItem(kind, slug) : null;
  if (slug && !item) {
    toast('找不到这条内容，刷新试试', 'error');
    return;
  }
  S.editor = item
    ? { kind, isNew: false, originalSlug: item.slug, slug: item.slug, data: { ...item.data }, body: item.body }
    : newEditor(kind);
  S.view = kind === 'post' ? 'posts' : 'notes';
  render();
  window.scrollTo({ top: 0 });
}

function newEditor(kind) {
  const date = today();
  return {
    kind,
    isNew: true,
    originalSlug: '',
    slug: kind === 'note' ? `${date}-untitled` : '',
    data:
      kind === 'post'
        ? { title: '', description: '', pubDate: date, tags: [], draft: false }
        : { date, kind: '一段话', title: '', tags: [], draft: false },
    body: '',
  };
}

function editorHTML() {
  const editor = S.editor;
  const isPost = editor.kind === 'post';
  const data = editor.data;
  const tags = Array.isArray(data.tags) ? data.tags.join(', ') : data.tags ?? '';

  return `
    <section class="page-head">
      <div>
        <h1>${editor.isNew ? '新建' : '编辑'}${isPost ? '文章' : '想法'}</h1>
        <p class="muted">保存即提交到 ${esc(S.cfg.branch)}，Actions 构建后上线</p>
      </div>
      <div class="row-actions">
        ${editor.isNew ? '' : `<button class="btn danger" data-action="delete-current">删除</button>`}
      </div>
    </section>

    <form id="ed-form" class="editor" autocomplete="off">
      <div class="editor-grid">
        <section class="card fields">
          <label>文件名（决定网址）
            <input name="slug" value="${esc(editor.slug)}" spellcheck="false" placeholder="${isPost ? 'my-new-post' : '2026-12-24-some-thought'}" />
          </label>
          ${
            isPost
              ? `
            <label>标题<input name="title" value="${esc(data.title ?? '')}" required /></label>
            <label>摘要<textarea name="description" rows="3" required>${esc(data.description ?? '')}</textarea></label>
            <div class="inline">
              <label>发布日期<input type="date" name="pubDate" value="${esc(String(data.pubDate ?? '').slice(0, 10))}" required /></label>
              <label>更新日期<input type="date" name="updatedDate" value="${esc(String(data.updatedDate ?? '').slice(0, 10))}" /></label>
            </div>`
              : `
            <div class="inline">
              <label>日期<input type="date" name="date" value="${esc(String(data.date ?? '').slice(0, 10))}" required /></label>
              <label>类型
                <select name="kind">
                  ${KINDS.map((kind) => `<option ${(data.kind ?? '一段话') === kind ? 'selected' : ''}>${kind}</option>`).join('')}
                </select>
              </label>
            </div>
            <label>标题（可选）<input name="title" value="${esc(data.title ?? '')}" /></label>`
          }
          <label>标签（逗号分隔）<input name="tags" value="${esc(tags)}" /></label>
          <label class="check"><input type="checkbox" name="draft" ${data.draft ? 'checked' : ''} /> 草稿（不发布）</label>
        </section>

        <section class="card bodycol">
          <div class="body-head"><span>正文（Markdown）</span><span class="muted small" id="wordcount"></span></div>
          <textarea name="body" spellcheck="false">${esc(editor.body ?? '')}</textarea>
        </section>
      </div>

      <div class="editor-foot">
        <span class="muted small" id="ed-hint"></span>
        <span class="spacer"></span>
        <button type="button" class="btn" data-action="cancel">取消</button>
        <button type="button" class="btn primary" data-action="save">保存并提交</button>
      </div>
    </form>`;
}

function updateWordCount() {
  const textarea = $('#ed-form textarea[name="body"]');
  const label = $('#wordcount');
  if (!textarea || !label) return;
  label.textContent = `${countWords(textarea.value)} 字`;
}

function captureEditor() {
  const form = $('#ed-form');
  if (!form || !S.editor) return;
  const values = Object.fromEntries(new FormData(form).entries());
  S.editor.slug = String(values.slug ?? '');
  S.editor.body = String(values.body ?? '');
  const tags = String(values.tags ?? '').split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  const draft = form.querySelector('[name="draft"]').checked;
  S.editor.data = S.editor.kind === 'post'
    ? {
        ...S.editor.data,
        title: values.title,
        description: values.description,
        pubDate: values.pubDate,
        updatedDate: values.updatedDate,
        tags,
        draft,
      }
    : { ...S.editor.data, date: values.date, kind: values.kind, title: values.title, tags, draft };
}

async function saveEditor() {
  const form = $('#ed-form');
  if (!form) return;
  captureEditor();
  const editor = S.editor;
  const isPost = editor.kind === 'post';
  const hint = $('#ed-hint');

  const slug = editor.slug.trim();
  if (!slug) return toast('文件名不能为空', 'error');
  if (!editor.isNew && slug !== editor.originalSlug) {
    const ok = window.confirm(`改文件名会改变网址：\n\n${editor.originalSlug} → ${slug}\n\n旧链接会 404，确定继续？`);
    if (!ok) return;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return toast('文件名只能用小写字母、数字和连字符', 'error');
  }
  if (isPost) {
    if (!editor.data.title?.trim()) return toast('标题不能为空', 'error');
    if (!editor.data.description?.trim()) return toast('摘要不能为空', 'error');
  } else if (!String(editor.data.date ?? '').trim()) {
    return toast('日期不能为空', 'error');
  }

  try {
    if (hint) hint.textContent = '提交中…';
    await saveContent(editor.kind, {
      slug,
      originalSlug: editor.isNew ? '' : editor.originalSlug,
      data: editor.data,
      body: editor.body,
      message: `内容：${editor.isNew ? '新增' : '更新'}${isPost ? '文章' : '想法'} ${slug}`,
    });
    S.editor = null;
    S.view = isPost ? 'posts' : 'notes';
    render();
    toast(`已提交：${slug}`, 'ok');
  } catch (error) {
    if (hint) hint.textContent = '';
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ 体检 */

async function runCheck() {
  toast('体检中…', 'progress');
  try {
    const tags = await loadTagSlugs();
    const issues = [];
    const postSlugs = new Set(S.posts.map((post) => post.slug));
    const noteSlugs = new Set(S.notes.map((note) => note.slug));

    const add = (level, scope, message) => issues.push({ level, scope, message });

    for (const item of [...S.posts, ...S.notes]) {
      const scope = `${item.kind === 'post' ? '文章' : '想法'}「${item.title || item.slug}」`;
      const linkRe = /\]\((\/[^)\s]+)\)/g;
      let match;
      while ((match = linkRe.exec(item.body)) !== null) {
        const link = match[1];
        if (link.startsWith('/blog/')) {
          const slug = link.slice('/blog/'.length).split(/[/#?]/)[0];
          if (slug && !postSlugs.has(slug)) add('error', scope, `链接 ${link} 指向不存在的文章`);
        } else if (link.startsWith('/notes/')) {
          const anchor = link.includes('#') ? link.split('#')[1] : '';
          if (anchor && !noteSlugs.has(anchor)) add('error', scope, `链接 ${link} 指向不存在的想法`);
        } else if (link.startsWith('/tags/')) {
          const slug = link.slice('/tags/'.length).split('/')[0];
          if (slug && !tags.has(slug)) add('warn', scope, `标签页 ${link} 可能不存在`);
        } else if (link.startsWith('/images/')) {
          const rel = link.slice('/images/'.length).split('?')[0];
          if (!S.images.has(rel)) add('error', scope, `图片 ${link} 不存在（public/images/ 里没有）`);
        }
      }
    }

    for (const post of S.posts) {
      const scope = `文章「${post.title}」`;
      if (post.draft) {
        const days = Math.floor((Date.now() - new Date(`${post.pubDate}T00:00:00Z`).getTime()) / 86_400_000);
        if (Number.isFinite(days) && days > 21) add('info', scope, `草稿放了 ${days} 天，要么发布要么删掉`);
      }
      if (post.pubDate && new Date(`${post.pubDate}T00:00:00Z`).getTime() > Date.now()) {
        add('warn', scope, `发布日期 ${post.pubDate} 在未来`);
      }
      if (post.description.length > 160) add('info', scope, '摘要超过 160 字，搜索结果里会被截断');
      if (!post.tags.length) add('info', scope, '没有标签');
      if (!post.words) add('error', scope, '正文是空的');
    }

    for (const note of S.notes) {
      const scope = `想法「${note.title || note.excerpt.slice(0, 12) || note.slug}」`;
      if (note.slug.slice(0, 10) !== note.date) add('warn', scope, `文件名日期和正文日期不一致（${note.slug.slice(0, 10)} vs ${note.date}）`);
      if (!note.chars) add('error', scope, '正文是空的');
    }

    for (const project of S.projects) {
      if (!project.links?.length) add('info', `项目「${project.name}」`, '没有链接，卡片点不进去');
    }

    const order = { error: 0, warn: 1, info: 2 };
    issues.sort((a, b) => order[a.level] - order[b.level]);
    S.check = {
      at: new Date().toISOString(),
      issues,
      counts: {
        error: issues.filter((item) => item.level === 'error').length,
        warn: issues.filter((item) => item.level === 'warn').length,
        info: issues.filter((item) => item.level === 'info').length,
      },
    };
    render();
    toast(S.check.counts.error ? `${S.check.counts.error} 个错误` : '体检完成', S.check.counts.error ? 'error' : 'ok');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function loadTagSlugs() {
  try {
    const file = await fetchFile('src/lib/tags.ts');
    const start = file.text.indexOf('slugMap');
    const end = file.text.indexOf('};', start);
    const block = file.text.slice(start, end);
    const map = new Map();
    const re = /([\w\u4e00-\u9fa5]+)\s*:\s*'([^']+)'/g;
    let match;
    while ((match = re.exec(block)) !== null) map.set(match[1], match[2]);

    const slug = (tag) => {
      if (map.has(tag)) return map.get(tag);
      if (/^[a-zA-Z0-9-]+$/.test(tag)) return tag.toLowerCase();
      let hash = 0;
      for (let i = 0; i < tag.length; i += 1) hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
      return `t-${hash.toString(36)}`;
    };

    const used = new Set();
    for (const item of [...S.posts, ...S.notes]) for (const tag of item.tags) used.add(tag);
    return new Set([...used].map(slug));
  } catch {
    return new Set();
  }
}

function checkHTML() {
  if (!S.check) {
    return `<section class="page-head"><div><h1>体检</h1>
      <p class="muted">死链、陈旧草稿、日期不一致——构建不会报错、线上会出问题的地方。</p></div>
      <div class="row-actions"><button class="btn primary" data-action="check">开始检查</button></div></section>`;
  }
  const { counts, issues, at } = S.check;
  return `
    <section class="page-head">
      <div><h1>体检</h1><p class="muted">${counts.error} 个错误 · ${counts.warn} 个提醒 · ${counts.info} 条建议 · ${formatTime(at)}</p></div>
      <div class="row-actions"><button class="btn" data-action="check">重新检查</button></div>
    </section>
    <div class="card">
      ${issues.length
        ? `<ul class="issues">${issues
            .map(
              (issue) => `<li class="issue ${issue.level}">
                <span class="badge ${issue.level}">${issue.level === 'error' ? '错误' : issue.level === 'warn' ? '提醒' : '建议'}</span>
                <span class="scope">${esc(issue.scope)}</span>
                <span>${esc(issue.message)}</span>
              </li>`,
            )
            .join('')}</ul>`
        : '<p class="ok-text">没有发现问题。</p>'}
    </div>`;
}

/* ------------------------------------------------------------------ 提示词 */

let promptCache = '';

async function loadPrompt() {
  if (promptCache) return promptCache;
  const res = await fetch('prompt.md', { cache: 'no-store' });
  if (!res.ok) throw new Error(`读不到 prompt.md（HTTP ${res.status}）`);
  promptCache = await res.text();
  return promptCache;
}

function promptHTML() {
  return `
    <section class="page-head">
      <div><h1>构建提示词</h1>
        <p class="muted">换一台电脑、换一个 Agent，把这段贴过去就能重搭一个本地工作台。</p></div>
      <div class="row-actions">
        <button class="btn" data-action="copy-prompt">复制全文</button>
        <a class="btn" href="prompt.md" download>下载 .md</a>
      </div>
    </section>
    <div class="card">
      <pre class="prompt" id="prompt-body">载入中…</pre>
    </div>`;
}

/* ------------------------------------------------------------------ 设置 */

function openSettings() {
  const cfg = S.cfg;
  openModal({
    title: '设置',
    body: `
      <p class="muted small">没有 token 也能浏览公开仓库；要编辑，需要一个只有这个仓库 Contents 读写权限的 fine-grained token。</p>
      <div class="inline">
        <label>仓库所有者<input id="cfg-owner" value="${esc(cfg.owner)}" /></label>
        <label>仓库名<input id="cfg-repo" value="${esc(cfg.repo)}" /></label>
        <label>分支<input id="cfg-branch" value="${esc(cfg.branch)}" /></label>
      </div>
      <label>GitHub token
        <input id="cfg-token" type="password" value="${esc(S.token)}" placeholder="github_pat_..." autocomplete="off" />
      </label>
      <label class="check"><input type="checkbox" id="cfg-remember" ${localStorage.getItem(TOKEN_KEY) ? 'checked' : ''} /> 记住 token（存在本机浏览器）</label>
      <details class="help">
        <summary>怎么生成 token</summary>
        <ol>
          <li>GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token</li>
          <li>Repository access：Only select repositories → ${esc(cfg.owner)}/${esc(cfg.repo)}</li>
          <li>Permissions → Repository permissions → Contents：Read and write</li>
          <li>生成后复制 <code>github_pat_...</code> 粘到这里</li>
        </ol>
        <p class="muted small">token 只保存在这个浏览器里（localStorage）。换设备重新填一次；怀疑泄露就去 GitHub 撤销。</p>
      </details>`,
    actions: [
      { label: '清除 token', action: 'clear-token', class: 'danger' },
      { label: '取消', action: 'close-modal' },
      { label: '保存', action: 'save-settings', class: 'primary' },
    ],
  });
}

async function saveSettings() {
  const cfg = {
    owner: $('#cfg-owner').value.trim() || DEFAULT_CFG.owner,
    repo: $('#cfg-repo').value.trim() || DEFAULT_CFG.repo,
    branch: $('#cfg-branch').value.trim() || DEFAULT_CFG.branch,
  };
  const token = $('#cfg-token').value.trim();
  const remember = $('#cfg-remember').checked;

  saveCfg(cfg);
  S.cfg = cfg;
  S.token = token;
  if (remember) rememberToken(token);
  else {
    localStorage.removeItem(TOKEN_KEY);
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
  }

  closeModal();
  S.loaded = false;
  render();
  await loadAll();
  toast(token ? '已连接，可以编辑了' : '已保存（只读模式）', token ? 'ok' : 'warn');
}

/* ------------------------------------------------------------------ 通用 */

let toastTimer = null;

function toast(message, kind = 'ok') {
  const box = $('#toasts');
  box.innerHTML = `<div class="toast ${kind}">${esc(message)}</div>`;
  if (toastTimer) clearTimeout(toastTimer);
  if (kind !== 'progress') {
    toastTimer = setTimeout(() => {
      box.innerHTML = '';
    }, 3600);
  }
}

function setBusy(text) {
  $('#chips').innerHTML = `<span class="chip">${esc(text)}</span>`;
}

function openModal({ title, body, actions }) {
  $('#overlay').hidden = false;
  const modal = $('#modal');
  modal.hidden = false;
  modal.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h2>${esc(title)}</h2><button class="btn ghost tiny" data-action="close-modal">✕</button></header>
      <div class="modal-body">${body}</div>
      <footer>${actions
        .map((item) => `<button class="btn ${item.class || ''}" data-action="${esc(item.action)}">${esc(item.label)}</button>`)
        .join('')}</footer>
    </div>`;
}

function closeModal() {
  $('#overlay').hidden = true;
  const modal = $('#modal');
  modal.hidden = true;
  modal.innerHTML = '';
}

function askDelete(kind, slug) {
  const item = findItem(kind, slug);
  if (!item) return;
  openModal({
    title: '删除',
    body: `<p>会把 <code>${esc(item.path)}</code> 从仓库里删掉。</p>
      <p class="muted small">提交之后才能从 git 历史里找回；删错了要手动恢复那一版。</p>`,
    actions: [
      { label: '取消', action: 'close-modal' },
      { label: '删除并提交', action: 'do-delete', class: 'danger' },
    ],
  });
  S.pendingDelete = item;
}

/* ------------------------------------------------------------------ 事件 */

document.addEventListener('click', async (event) => {
  const nav = event.target.closest('[data-view]');
  if (nav) {
    S.view = nav.dataset.view;
    S.editor = null;
    render();
    if (S.view === 'prompt') {
      try {
        $('#prompt-body').textContent = await loadPrompt();
      } catch (error) {
        $('#prompt-body').textContent = error.message;
      }
    }
    return;
  }

  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;

  try {
    if (action === 'close-modal') return closeModal();
    if (action === 'theme') return toggleTheme();
    if (action === 'settings') return openSettings();
    if (action === 'save-settings') return await saveSettings();
    if (action === 'clear-token') {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      S.token = '';
      closeModal();
      toast('token 已清除', 'warn');
      S.loaded = false;
      render();
      return await loadAll();
    }
    if (action === 'reload') {
      S.loaded = false;
      render();
      return await loadAll();
    }
    if (action === 'new') return openEditor(trigger.dataset.kind, '');
    if (action === 'edit') return openEditor(trigger.dataset.kind, trigger.dataset.slug);
    if (action === 'delete') return askDelete(trigger.dataset.kind, trigger.dataset.slug);
    if (action === 'do-delete') {
      const item = S.pendingDelete;
      closeModal();
      if (!item) return;
      await deleteContent(item);
      return;
    }
    if (action === 'cancel') {
      S.editor = null;
      render();
      return;
    }
    if (action === 'save') return await saveEditor();
    if (action === 'delete-current') return askDelete(S.editor.kind, S.editor.originalSlug);
    if (action === 'check') return await runCheck();
    if (action === 'copy-prompt') {
      const text = await loadPrompt();
      await navigator.clipboard.writeText(text);
      return toast('提示词已复制', 'ok');
    }
    if (action === 'project-add') {
      S.projects = collectProjects();
      S.projects.push({ name: '', summary: '', stack: [], status: '进行中' });
      return render();
    }
    if (action === 'project-remove') {
      S.projects = collectProjects();
      S.projects.splice(Number(trigger.dataset.index), 1);
      return render();
    }
    if (action === 'project-save') {
      const projects = collectProjects();
      const empty = projects.find((project) => !project.name.trim() || !project.summary.trim());
      if (empty) return toast('每个项目都要有名称和简介', 'error');
      S.projects = projects;
      await saveProjects(projects);
      return;
    }
  } catch (error) {
    toast(error.message, 'error');
  }
});

document.addEventListener('submit', (event) => {
  if (event.target.id !== 'ed-form') return;
  event.preventDefault();
  saveEditor();
});

document.addEventListener('input', (event) => {
  if (event.target.matches('#ed-form textarea[name="body"]')) updateWordCount();
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && S.editor) {
    event.preventDefault();
    saveEditor();
  }
  if (event.key === 'Escape' && !$('#modal').hidden) closeModal();
});

$('#overlay').addEventListener('click', closeModal);

/* ------------------------------------------------------------------ 主题 */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('studio-theme', theme);
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

const savedTheme = localStorage.getItem('studio-theme');
if (savedTheme === 'dark' || savedTheme === 'light') applyTheme(savedTheme);

/* ------------------------------------------------------------------ 启动 */

(async () => {
  if (S.token) render();
  await loadAll();
})();
