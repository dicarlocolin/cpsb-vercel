const escapeText = value => value.replace(/[&<>]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;'}[c]));

export function htmlPage({title, headers, rows}) {
  const cells = (values, tag) => values.map(v => `<${tag}>${escapeText(v)}</${tag}>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeText(title || 'Scoreboard')}</title>
<style>
body{background:#131517;color:white;margin:24px;font:600 14px Arial,sans-serif}
h1{font-size:20px}table{border-collapse:collapse;background:#1a1c20;white-space:pre}
th,td{text-align:left;padding:10px 14px}th{color:#bdc6d5;border-bottom:1px solid #414752}
tbody tr:nth-child(even){background:#26282c}
</style>
${title ? `<h1>${escapeText(title)}</h1>` : ''}
<table><thead><tr>${cells(headers,'th')}</tr></thead>
<tbody>${rows.map(row => `<tr>${cells(row,'td')}</tr>`).join('\n')}</tbody></table></html>`;
}

const rowHeight = 36;
function layout({title, headers, rows}) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = 'bold 14px Arial, sans-serif';
  const widths = headers.map((label, i) => {
    let width = ctx.measureText(label).width;
    for (const row of rows) width = Math.max(width, ctx.measureText(row[i]).width);
    return Math.ceil(width) + 32;
  });
  ctx.font = 'bold 20px Arial, sans-serif';
  const width = Math.max(widths.reduce((a,b) => a+b), Math.ceil(ctx.measureText(title).width)+32);
  return {widths, width, top: title ? 52 : 0};
}

function svgPage({title, headers, rows}, {widths, width, top}) {
  const height = top + (rows.length + 1) * rowHeight;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, sans-serif" font-weight="bold" font-size="14" fill="white" xml:space="preserve">
<rect width="100%" height="100%" fill="#1a1c20"/>`];
  if (title) parts.push(`<text x="16" y="33" font-size="20">${escapeText(title)}</text>`);
  function line(values, index) {
    const y = top + index * rowHeight;
    if (index % 2 === 0) parts.push(`<rect y="${y}" width="100%" height="${rowHeight}" fill="#26282c"/>`);
    let x = 16;
    values.forEach((value,i) => {
      parts.push(`<text x="${x}" y="${y+23}" fill="${index ? 'white' : '#bdc6d5'}">${escapeText(value)}</text>`);
      x += widths[i];
    });
  }
  line(headers, 0);
  rows.forEach((row,i) => line(row,i+1));
  parts.push('</svg>');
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
  if (format === 'html') return new Blob([htmlPage(table)], {type:'text/html'});
  const dimensions = layout(table);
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
    const headers = Array.from($('head').rows[0].cells, cell => cell.textContent);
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
