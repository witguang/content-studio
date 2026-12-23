# 内容工作台 · 构建提示词

把这个提示词整段发给任意编码 Agent（DeepSeek Harness / Codex / Claude Code 等），在个人网站仓库根目录执行。它在仓库里加一个**本地**的内容工作台，用来增删改文章、想法和项目，并完成构建与发布。

---

## 背景

仓库是一个 Astro 静态站，内容用 content collections 管理：

- `src/content/blog/*.md`：文章，frontmatter 字段 `title` / `description` / `pubDate` / `updatedDate` / `tags` / `draft`
- `src/content/notes/*.md`：想法，frontmatter 字段 `date` / `kind`（一句话 | 一段话 | 小故事）/ `title` / `tags` / `draft`
- `src/data/projects.ts`：项目数组
- 构建是 `npm run build`，`git push` 之后由 GitHub Actions 部署
- 依赖只有 astro 和官方集成，没有数据库、没有后端

## 目标

加一个本地工作台 `studio/`，用 `npm run studio` 启动，浏览器打开 `http://127.0.0.1:4322`，覆盖日常的内容增删改和发布前检查。

## 硬约束

1. **零新依赖**：只用 Node 内置模块和原生浏览器 API；不引入框架，不改动站点依赖。
2. **只监听 127.0.0.1**，不做鉴权——它是本机工具，不该暴露到局域网。
3. **只写这几个位置**：`src/content/blog/`、`src/content/notes/`、`src/data/projects.ts`、`dist/`、`.studio-trash/`；其余文件一律不碰。
4. **保存前校验**：必填项、日期格式、枚举值、slug 规则；错误用中文说明。构建失败不能污染仓库。
5. **格式与仓库一致**：frontmatter 用单引号、字段固定顺序；`projects.ts` 按原有的单引号 + 80 列换行输出，避免整片格式 diff。
6. **删除一律进 `.studio-trash/` 并可还原**，不直接 `unlink`。
7. 不新增任何会被 Astro 构建进去的页面。

## 功能

- **总览**：文章 / 想法 / 项目的数量与总字数；本地 HEAD、上次构建、线上 `version.json` 三者对照；未提交改动；最近提交；一键构建。
- **文章**：列表（标题、日期、字数、标签、草稿徽章）；新建 / 编辑（frontmatter 表单 + Markdown 正文）；改文件名时警告旧链接会 404；删除进回收站。
- **想法**：同上，`kind` 限定三个枚举值；文件名日期与正文日期不一致时给出提醒。
- **项目**：表单编辑 `projects.ts`，支持增删、状态、技术栈、链接、精选；保存后文件格式不变。
- **回收站**：列出被删内容，一键还原到原位置；原位置已有同名文件时明确报错。
- **体检**：死链（指向不存在的文章 / 想法 / 图片）、放了 30 天以上的草稿、未来日期、文件名与正文日期不一致、没有映射的中文标签、没有链接的项目。
- **发布**：填写提交信息 → `git add -A` → `commit` → `push`，输出原样展示；失败时给出可读原因（代理残留、网络超时），并区分「本地已提交、只差推送」。
- **构建**：直接调 `node node_modules/astro/bin/astro.mjs build`（不经过 npm shell），输出展示在页面底部；成功后 `127.0.0.1:4323` 静态托管 `dist/` 供预览。

## 验收

1. `npm run studio` 起服务，首页 3 秒内可用，控制台无报错。
2. 新建一篇文章 → 保存 → 文件出现且 frontmatter 合法 → 构建通过 → 删除 → 回收站出现 → 还原 → 文件回来。
3. 打开已有文章、只改正文、保存，`git diff` 里只有正文那几行。
4. 项目页原样保存一次，`git diff` 为空。
5. 体检能报出仓库里真实存在的死链或陈旧草稿。
6. 断网点发布，页面给出「网络 / 代理」原因，而不是只抛一段英文。
