/**
 * 极简 Markdown 渲染。
 *
 * 为什么自己写：插件里不能随便引第三方库（打包体积、版本冲突）。
 * 而 agent 输出的 Markdown 不渲染，满屏都是 ## 和 **，根本没法读。
 *
 * 支持：标题、粗体、斜体、行内代码、代码块、列表、引用、链接、分割线、表格。
 * 不支持：HTML 直出（安全考虑，一律转义）。
 */

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 行内元素：粗体、斜体、代码、链接。 */
function inline(text) {
  let out = escapeHtml(text);
  // 行内代码先处理，避免里面的 * 被当粗体
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return out;
}

/**
 * 把 Markdown 转成 HTML 字符串。
 *
 * 逐行扫描，维护"当前在哪个块里"（段落/列表/代码块/表格），
 * 遇到块边界就收口。这是最朴素但足够可靠的做法。
 */
export function renderMarkdown(source) {
  if (source === null || source === undefined) return '';
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCode = false;
  let codeBuffer = [];
  let listType = null;   // 'ul' | 'ol'
  let inTable = false;
  let tableHead = true;

  const closeList = () => {
    if (listType !== null) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push('</tbody></table>');
      inTable = false;
      tableHead = true;
    }
  };

  for (const raw of lines) {
    // 代码块
    if (raw.trimStart().startsWith('```')) {
      if (inCode) {
        out.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
        codeBuffer = [];
        inCode = false;
      } else {
        closeList();
        closeTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuffer.push(raw);
      continue;
    }

    const line = raw.trimEnd();

    // 空行：收口所有块
    if (line.trim() === '') {
      closeList();
      closeTable();
      continue;
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      closeList();
      closeTable();
      out.push('<hr class="md-hr">');
      continue;
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading !== null) {
      closeList();
      closeTable();
      const level = heading[1].length;
      out.push(`<h${level} class="md-h${level}">${inline(heading[2])}</h${level}>`);
      continue;
    }

    // 引用
    if (line.trimStart().startsWith('>')) {
      closeList();
      closeTable();
      out.push(`<blockquote class="md-quote">${inline(line.trimStart().slice(1).trim())}</blockquote>`);
      continue;
    }

    // 表格
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      // 分隔行 |---|---|
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        continue;
      }
      closeList();
      if (!inTable) {
        inTable = true;
        tableHead = true;
        out.push('<table class="md-table"><thead><tr>');
        out.push(cells.map((c) => `<th>${inline(c)}</th>`).join(''));
        out.push('</tr></thead><tbody>');
        tableHead = false;
        continue;
      }
      out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      continue;
    } else {
      closeTable();
    }

    // 无序列表
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet !== null) {
      if (listType !== 'ul') {
        closeList();
        out.push('<ul class="md-ul">');
        listType = 'ul';
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }

    // 有序列表
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ordered !== null) {
      if (listType !== 'ol') {
        closeList();
        out.push('<ol class="md-ol">');
        listType = 'ol';
      }
      out.push(`<li>${inline(ordered[1])}</li>`);
      continue;
    }

    // 普通段落
    closeList();
    out.push(`<p class="md-p">${inline(line)}</p>`);
  }

  if (inCode && codeBuffer.length > 0) {
    out.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
  }
  closeList();
  closeTable();

  return out.join('');
}

export const MARKDOWN_CSS = `
.md{font-size:12.5px;line-height:1.72;color:var(--tx2);word-break:break-word}
.md-p{margin:0 0 8px}
.md-p:last-child{margin-bottom:0}
.md-h1,.md-h2,.md-h3,.md-h4,.md-h5,.md-h6{color:var(--tx);font-weight:650;margin:14px 0 7px;line-height:1.4}
.md-h1{font-size:16px;padding-bottom:6px;border-bottom:1px solid var(--line)}
.md-h2{font-size:14.5px}
.md-h3{font-size:13px}
.md-h4,.md-h5,.md-h6{font-size:12.5px;color:var(--tx2)}
.md-h1:first-child,.md-h2:first-child,.md-h3:first-child{margin-top:0}
.md-code{background:#1a2430;padding:1px 5px;border-radius:4px;font-family:ui-monospace,monospace;
         font-size:11.5px;color:#9dc0ff}
.md-pre{background:#0a0f14;border:1px solid #1a2430;border-radius:8px;padding:10px 12px;
        overflow-x:auto;margin:0 0 10px}
.md-pre code{font-family:ui-monospace,monospace;font-size:11px;line-height:1.6;color:#b8c6d9;
             white-space:pre}
.md-ul,.md-ol{margin:0 0 8px;padding-left:20px}
.md-ul li,.md-ol li{margin-bottom:3px}
.md-quote{border-left:3px solid #2b3947;padding:2px 0 2px 12px;margin:0 0 8px;color:var(--tx3)}
.md-hr{border:0;border-top:1px solid var(--line);margin:12px 0}
.md-table{border-collapse:collapse;width:100%;margin:0 0 10px;font-size:11.5px}
.md-table th{text-align:left;color:var(--tx3);font-weight:500;padding:5px 9px;
             border-bottom:1px solid var(--line);white-space:nowrap}
.md-table td{padding:5px 9px;border-bottom:1px solid #151b23;vertical-align:top}
.md a{color:#4c8dff;text-decoration:none}
.md a:hover{text-decoration:underline}
.md strong{color:var(--tx);font-weight:650}
`;
