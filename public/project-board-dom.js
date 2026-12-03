const rowSelector = '[data-project-row-order][data-project-row-item]';
const key = (orderId, itemId) => JSON.stringify([orderId, itemId]);

export function createProjectBoardDom(content) {
  const groups = new Map([...content.querySelectorAll('[data-project-stage]')].map(group => [group.dataset.projectStage, group]));
  const rows = new Map();

  function editing(row) {
    const focused = content.ownerDocument.activeElement;
    return row.hasAttribute('data-project-saving') || row.contains(focused) && focused.matches('select, input, textarea');
  }

  function newRow(group, html) {
    const range = content.ownerDocument.createRange();
    range.selectNodeContents(group);
    return range.createContextualFragment(html).firstElementChild;
  }

  function update(jobs, { collapsed, rowHtml, rowVersion, force }) {
    const desired = new Map([...groups.keys()].map(status => [status, []]));
    const wanted = new Set();
    for (const job of jobs) {
      if (!collapsed.has(job.status)) {
        desired.get(job.status).push(job);
        wanted.add(key(job.id, job.itemId));
      }
    }
    for (const [id, record] of rows) {
      if (!wanted.has(id) && (record.row === force || !editing(record.row))) {
        record.row.remove();
        rows.delete(id);
      }
    }

    for (const [status, group] of groups) {
      const list = desired.get(status);
      const locked = row => row?.matches(rowSelector) && row !== force && editing(row);
      let cursor = group.firstElementChild.nextElementSibling;
      for (const [index, job] of list.entries()) {
        const id = key(job.id, job.itemId);
        let record = rows.get(id);
        if (locked(record?.row)) {
          if (cursor === record.row) cursor = cursor.nextElementSibling;
          continue;
        }
        const version = rowVersion(job);
        if (!record || version.some((value, index) => value !== record.version[index])) {
          const next = newRow(group, rowHtml(job, index + 1));
          if (!record) {
            record = { row: next, version };
            rows.set(id, record);
          } else {
            // Keep the row itself focused when it is navigated by keyboard.
            record.row.className = next.className;
            record.row.setAttribute('aria-label', next.getAttribute('aria-label'));
            for (let i = 0; i < next.children.length; i += 1) {
              if (!record.row.children[i].isEqualNode(next.children[i])) record.row.children[i].replaceWith(next.children[i].cloneNode(true));
            }
            record.version = version;
          }
        }
        while (cursor && locked(cursor) && !wanted.has(key(cursor.dataset.projectRowOrder, cursor.dataset.projectRowItem))) cursor = cursor.nextElementSibling;
        const { row } = record;
        if (row !== cursor) {
          const focused = row === content.ownerDocument.activeElement;
          group.insertBefore(row, cursor);
          if (focused) row.focus({ preventScroll: true });
        }
        cursor = row.nextElementSibling;
        const number = row.querySelector('.project-row-number');
        if (number && number.textContent !== String(index + 1)) number.textContent = index + 1;
      }
    }
  }

  return { update };
}
