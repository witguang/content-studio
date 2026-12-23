# 内容工作台

witguang 个人网站的浏览器版内容工作台。纯静态，跑在 GitHub Pages 上，没有后端：
读内容走 GitHub Contents API，写操作是一次提交，构建和部署交给仓库里已有的 GitHub Actions。

https://witguang.github.io/content-studio/

## 怎么用

1. 打开上面的地址。
2. 不填 token 也能浏览文章和想法（只读）。
3. 要编辑，点右上角「设置」，填一个 fine-grained token：
   - GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens
   - Repository access：只选 `witguang/website`
   - Permissions：Contents → Read and write
   - 生成后复制 `github_pat_...`，粘进设置里
4. 改完保存即提交到 `main`，约一分钟后线上生效。

token 只存在你自己的浏览器（localStorage），不会发到别的地方。换设备重新填一次；怀疑泄露就去 GitHub 撤销。

## 页面

- **总览**：数量、最近提交、最近一次部署状态
- **文章 / 想法**：新建、编辑、删除（删除是一次提交，可从 git 历史恢复）
- **项目**：编辑 `src/data/projects.ts`，输出格式和仓库原文一致
- **体检**：死链、陈旧草稿、日期不一致、没有映射的标签
- **提示词**：生成这个工作台的完整提示词，可复制给任意 Agent，在别的电脑上重搭本地版

## 本地跑

```bash
python -m http.server 8080    # 或者任意静态服务器
# 打开 http://127.0.0.1:8080
```

直接双击 `index.html` 不行：ES module 需要 http 协议。

## 文件

| 文件 | 说明 |
| --- | --- |
| `index.html` | 页面骨架 |
| `app.js` | 全部逻辑：GitHub API、frontmatter 读写、views |
| `style.css` | 样式，与站点的日 / 夜主题同源 |
| `prompt.md` | 构建提示词 |
| `manifest.json` | 可以「添加到主屏幕」 |
