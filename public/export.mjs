const escapeText = value => value.replace(/[&<>]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;'}[c]));
const sans = 'Inter,sans-serif', mono = "'JetBrains Mono',monospace";
const heading = "'Zalando Sans Expanded',sans-serif";
const padding = 16, rowHeight = 34, radius = 8;

// SVG images have an isolated font environment. Inline the same subsets the
// browser loaded for the scoreboard, so downloaded files work offline too.
async function embedFonts({title, headers, rows, nameIndex}) {
  if (!globalThis.document?.fonts) return '';
  await document.fonts.ready;
  const sheet = document.getElementById('fonts')?.sheet;
  if (!sheet) return '';
  const samples = new Map([
    ['Inter',headers.join('') + rows.map(row => row[nameIndex]).join('')],
    ['JetBrains Mono',rows.map(row => row.filter((_,i) => i!==nameIndex).join('')).join('')],
    ['Zalando Sans Expanded',title]
  ]);
  await Promise.all([...samples].map(([family,text]) => document.fonts.load(`600 13px "${family}"`,text)));
  const rules = [...sheet.cssRules].filter(({style}) => {
    if (!style || !style.fontWeight.includes('600')) return false;
    const sample = samples.get(style.fontFamily.replace(/["']/g,''));
    if (!sample) return false;
    const ranges = style.getPropertyValue('unicode-range');
    if (!ranges) return true;
    const points = [...new Set(sample)].map(c => c.codePointAt(0));
    return ranges.split(',').some(range => {
      const [low,high=low] = range.trim().slice(2).split('-');
      return points.some(p => p >= parseInt(low,16) && p <= parseInt(high,16));
    });
  });
  return (await Promise.all(rules.map(async rule => {
    const source = rule.style.getPropertyValue('src').match(/url\(["']?([^"')]+)["']?\)/)?.[1];
    if (!source) return '';
    const response = await fetch(source);
    if (!response.ok) throw Error('Could not load scoreboard fonts.');
    const blob = await response.blob();
    const reader = new FileReader();
    const data = await new Promise((resolve,reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return rule.cssText.replace(source,data);
  }))).join('\n');
}

export function htmlPage({title, headers, rows, nameIndex}, fonts='') {
  const cells = (values, tag) => values.map((v,i) => `<${tag}${i===nameIndex?' class="name"':''}>${escapeText(v)}</${tag}>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeText(title || 'Scoreboard')}</title>
<style>
${fonts}
body{background:#131517;color:white;margin:0;padding:${padding}px;width:max-content;font:600 13px ${sans}}
h1{font:600 18px/34px ${heading};margin:0 0 16px}
main{background:#1a1c20;border:1px solid #313336;border-radius:${radius}px;overflow:hidden}
table{border-collapse:collapse;width:100%;white-space:pre}
th,td{box-sizing:border-box;text-align:left;padding:0 12px;height:${rowHeight}px}
th{color:#ffffff99;border-bottom:1px solid #ffffff1a}
th+th{border-left:1px solid #313336}
td:not(.name){font-family:${mono}}
tbody tr:nth-child(even){background:#ffffff0d}
</style>
${title ? `<h1>${escapeText(title)}</h1>` : ''}
<main><table><thead><tr>${cells(headers,'th')}</tr></thead>
<tbody>${rows.map(row => `<tr>${cells(row,'td')}</tr>`).join('\n')}</tbody></table></main></html>`;
}

function layout({title, headers, rows, nameIndex}, fonts) {
  const ctx = document.createElement('canvas').getContext('2d');
  const widths = headers.map((label, i) => {
    ctx.font = '600 13px '+sans;
    let width = ctx.measureText(label).width;
    ctx.font = '600 13px '+(i===nameIndex?sans:mono);
    for (const row of rows) width = Math.max(width, ctx.measureText(row[i]).width);
    return Math.ceil(width) + 26;
  });
  ctx.font = '600 18px '+heading;
  const cardWidth = Math.max(widths.reduce((a,b) => a+b), Math.ceil(ctx.measureText(title).width)+2);
  return {widths, cardWidth, top: padding + (title ? 50 : 0), fonts};
}

function svgPage({title, headers, rows, nameIndex}, {widths, cardWidth, top, fonts}) {
  const cardHeight = (rows.length + 1) * rowHeight;
  const height = top + cardHeight + padding, width = cardWidth + padding*2;
  const card = `x="${padding}" y="${top}" width="${cardWidth}" height="${cardHeight}" rx="${radius}"`;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${sans}" font-weight="600" font-size="13" fill="white" xml:space="preserve">
<style>${fonts}</style>
<rect width="100%" height="100%" fill="#131517"/>
<clipPath id="card"><rect ${card}/></clipPath>
<rect ${card} fill="#1a1c20"/>`];
  if (title) parts.push(`<text x="${padding}" y="${padding+23}" font-family="${heading}" font-size="18">${escapeText(title)}</text>`);
  parts.push(`<g clip-path="url(#card)"><path d="M${padding} ${top+rowHeight}h${cardWidth}" stroke="white" stroke-opacity=".1"/>`);
  function line(values, index) {
    const y = top + index * rowHeight;
    if (index && index % 2 === 0) parts.push(`<rect y="${y}" width="100%" height="${rowHeight}" fill-opacity=".05"/>`);
    let x = padding;
    values.forEach((value,i) => {
      if (!index && i) parts.push(`<path d="M${x} ${top}v${rowHeight}" stroke="#313336"/>`);
      parts.push(`<text x="${x+12}" y="${y+22}" font-family="${index && i!==nameIndex ? mono : sans}" fill-opacity="${index ? 1 : .6}">${escapeText(value)}</text>`);
      x += widths[i];
    });
  }
  line(headers, 0);
  rows.forEach((row,i) => line(row,i+1));
  parts.push(`</g><rect ${card} fill="none" stroke="#313336"/></svg>`);
  return new Blob(parts, {type:'image/svg+xml'});
}

async function raster(svg) {
  const image = new Image();
  image.src = URL.createObjectURL(svg);
  try {
    await image.decode();
    const {width, height} = image;
    const scale = Math.min(2, 16384/width, 16384/height, Math.sqrt(32000000/(width*height)));
    if (scale < 0.75) throw Error('Table too large for an image. Select fewer items or use SVG or HTML.');
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

// One lossless RGB image per PDF page. Offsets count bytes, including binary streams.
export async function pdfDocument(pages) {
  const parts = [], offsets = [0], kids = [];
  let size = 0;
  function append(part) {
    parts.push(part);
    size += typeof part === 'string' ? part.length : part.size; // PDF syntax is ASCII
  }
  function object(id, body, stream) {
    offsets[id] = size;
    append(`${id} 0 obj\n<<${body}`);
    if (stream) {
      append(` /Length ${stream.size}>>\nstream\n`);
      append(stream);
      append('\nendstream');
    } else append('>>');
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object(1, '/Type /Catalog /Pages 2 0 R');
  for await (const {width, height, data} of pages) {
    const id = 3 + kids.length * 3;
    kids.push(`${id} 0 R`);
    const scale = Math.min(0.375, 14000/width, 14000/height);
    const w = Math.ceil(width*scale), h = Math.ceil(height*scale);
    object(id, `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Table ${id+2} 0 R >> >> /Contents ${id+1} 0 R`);
    object(id+1, '', new Blob([`q ${w} 0 0 ${h} 0 0 cm /Table Do Q`]));
    object(id+2, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, data);
  }
  object(2, `/Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}]`);
  const start = size;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10,'0')+' 00000 n \n');
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, {type:'application/pdf'});
}

async function* pdfPages(table, dimensions) {
  for (let i=0; i<table.rows.length; i+=30) {
    const page = {...table, rows:table.rows.slice(i,i+30)};
    const canvas = await raster(svgPage(page, dimensions));
    const {width, height} = canvas;
    const {data} = canvas.getContext('2d').getImageData(0,0,width,height);
    // Discard the opaque alpha channel in place.
    for (let src=0, dest=0; src<data.length; src+=4) {
      data[dest++] = data[src];
      data[dest++] = data[src+1];
      data[dest++] = data[src+2];
    }
    const rgb = new Blob([data.subarray(0,width*height*3)]);
    const compressed = rgb.stream().pipeThrough(new CompressionStream('deflate'));
    yield {width, height, data:await new Response(compressed).blob()};
  }
}

export async function exportFile(table, format) {
  // Managed browsers may allow the stylesheet but block the font files.
  const fonts = await embedFonts(table).catch(() => '');
  if (format === 'html') return new Blob([htmlPage(table, fonts)], {type:'text/html'});
  const dimensions = layout(table, fonts);
  if (format === 'pdf') return pdfDocument(pdfPages(table, dimensions));
  const svg = svgPage(table, dimensions);
  if (format === 'svg') return svg;
  const canvas = await raster(svg);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw Error('PNG encoding failed. Try a smaller selection.');
  return png;
}

function checklist(container, all, labels, update) {
  container.replaceChildren();
  const boxes = labels.map(text => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    label.append(box, text);
    container.append(label);
    return box;
  });
  function sync() {
    const count = boxes.filter(box => box.checked).length;
    all.checked = count > 0 && count === boxes.length;
    all.indeterminate = count > 0 && count < boxes.length;
  }
  all.disabled = !boxes.length;
  all.onchange = () => {
    for (const box of boxes) box.checked = all.checked;
    update();
  };
  container.onchange = () => { sync(); update(); };
  sync();
  return (_, i) => boxes[i].checked;
}

export function setupExport(hideTooltip) {
  const $ = id => document.getElementById(id);
  const dialog = $('exportDialog'), submit = $('download'), error = $('exportError');
  $('export').onclick = () => {
    hideTooltip();
    const title = $('title').textContent;
    const columns = Array.from($('head').rows[0].cells);
    const headers = columns.map(cell => cell.textContent);
    const teams = Array.from($('rows').rows, tr => {
      const name = tr.querySelector('[data-field="TeamName"]')?.textContent;
      const id = tr.dataset.teamId;
      return {label:name && name !== id ? name+' ('+id+')' : id,
              cells:Array.from(tr.cells, cell => cell.textContent)};
    });
    const columnSelected = checklist($('exportColumns'), $('allColumns'), headers, update);
    const teamSelected = checklist($('exportTeams'), $('allTeams'), teams.map(t => t.label), update);
    function update() {
      const cols = headers.filter(columnSelected).length, count = teams.filter(teamSelected).length;
      error.textContent = !teams.length ? 'Configure teams before exporting.' :
        !cols || !count ? 'Select at least one column and one team.' : '';
      submit.disabled = !cols || !count;
      submit.textContent = 'Download '+$('exportFormat').value.toUpperCase();
    }
    $('exportFormat').onchange = update;
    $('exportCancel').onclick = () => dialog.close();
    $('exportForm').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const format = $('exportFormat').value;
      const table = {
        title: $('exportName').checked ? title : '',
        headers: headers.filter(columnSelected),
        nameIndex: columns.filter(columnSelected).findIndex(cell => cell.classList?.contains('name')),
        rows: teams.filter(teamSelected).map(t => t.cells.filter(columnSelected))
      };
      const controls = [...dialog.querySelectorAll('input, select, button, fieldset')];
      controls.forEach(control => control.disabled = true);
      dialog.oncancel = e => e.preventDefault();
      submit.textContent = 'Preparing…';
      try {
        const file = await exportFile(table, format);
        const link = document.createElement('a');
        link.download = (table.title.replace(/[^a-z0-9_-]+/gi,'-').slice(0,100) || 'scoreboard')+'.'+format;
        link.href = URL.createObjectURL(file);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        dialog.close();
      } catch (err) {
        error.textContent = 'Export failed. '+err.message;
      } finally {
        controls.forEach(control => control.disabled = false);
        dialog.oncancel = null;
        submit.textContent = 'Download '+format.toUpperCase();
      }
    };
    update();
    dialog.showModal();
  };
}
