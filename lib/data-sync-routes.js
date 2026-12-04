import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CATALOG_REVISIONS, REVISION_GROUPS, viewRevisionGroups } from '../public/data-revision-policy.js';
import { effectivePermissions, publicUser } from './access.js';
import { editableVersion, revisionMetadata } from './data-revisions.js';
import { canUseCancellationStream } from './cancellation-requests.js';
import { finishingRecordVersionKey } from '../public/finishing-types.js';
import { PRODUCT_DISPLAY_ORDER_VERSION_KEY } from '../public/product-display-order.js';

const publicFolder = new URL('../public/', import.meta.url);
const index = readFileSync(new URL('index.html', publicFolder), 'utf8');
const configuredVersion = process.env.APP_VERSION || process.env.RENDER_GIT_COMMIT;
export const appVersion = /^[\w.-]{1,100}$/.test(configuredVersion || '') ? configuredVersion :
  createHash('sha256').update(index).update(readFileSync(new URL('app.js', publicFolder))).digest('hex').slice(0, 20);
const version = encodeURIComponent(appVersion);
const html = index.replace('</head>', `<meta name="manna-app-version" content="${version}">\n</head>`)
  .replace(/(href|src)="(\/[^"?#]+\.(?:js|css))"/g, (_, attribute, path) => `${attribute}="${path}?v=${version}"`);
export function serveApp(_req, res) { res.set('Cache-Control', 'no-store').type('html').send(html); }

function permittedGroups(user, view) {
  const permissions = effectivePermissions(user);
  const can = permission => permissions.includes(permission);
  const canCatalog = can('pos.view') || can('master.view');
  const groups = view === 'master' && !can('master.view') ? ['customers', 'permissions'] : viewRevisionGroups[view] || REVISION_GROUPS;
  return groups.filter(group =>
    CATALOG_REVISIONS.includes(group) ? canCatalog || group === 'production' && can('stock.view') && view === 'stock'
      : group === 'orders' ? can('orders.view') || can('reports.view')
      : group === 'inventory' ? canCatalog || can('stock.view')
      : group === 'customers' ? can('customers.view') || can('customers.create') || can('deposit.use')
      : group === 'permissions' && can('users.manage'));
}
export const userRevision = (meta, user, view) => revisionMetadata(meta, permittedGroups(user, view), appVersion);

const records = ['products', 'materials', 'machines', 'pics'];
export function catalogRecordVersions(data) {
  const versions = {
    'finishings/display-order': editableVersion(data, { collection: 'finishings', id: 'display-order' }),
    [PRODUCT_DISPLAY_ORDER_VERSION_KEY]: editableVersion(data, { collection: 'products', id: 'display-order' })
  };
  for (const collection of records) {
    for (const row of data[collection] || []) if (!row.deletedAt) {
      versions[`${collection}/${row.id}`] = editableVersion({ [collection]: [row] }, { collection, id: row.id });
    }
  }
  for (const row of data.finishings || []) {
    if (row.deletedAt) continue;
    const selector = { collection: 'finishings', id: row.id };
    const version = editableVersion(data, { ...selector, code: row.code ?? '' });
    if (version) versions[finishingRecordVersionKey(row)] = version;
    const legacy = editableVersion(data, selector);
    if (legacy) versions[`finishings/${row.id}`] = legacy;
  }
  return versions;
}

export const catalogKeys = ['products', 'productDisplayOrder', 'materials', 'finishings', 'finishingDisplayOrder', 'machines', 'pics', 'catalogOptions', 'homeCampaign', 'posBarcodeEnabled'];
export function registerDataSync(app, { store, catalogData, stockData, shirtAvailability }) {
  app.get('/api/data-revisions', (req, res) => {
    const meta = req.security.revisionMeta || store.dataRevisions;
    const groups = permittedGroups(req.user, req.query.view);
    if (req.query.notifications === 'yes' && canUseCancellationStream(req.user)) groups.push('cancellations');
    res.json(revisionMetadata(meta, groups, appVersion));
  });

  app.get('/api/data-refresh', async (req, res, next) => {
    try {
      const { view, section } = req.query;
      const permissions = effectivePermissions(req.user);
      const allowed = permission => permissions.includes(permission);
      let keys, project, groups;
      if (section === 'catalog' && ['pos', 'master'].includes(view) && allowed(view === 'pos' ? 'pos.view' : 'master.view')) {
        keys = catalogKeys;
        project = data => catalogData(data, req.user, view);
        groups = CATALOG_REVISIONS;
      } else if (section === 'inventory' && view === 'stock' && allowed('stock.view')) {
        keys = ['materials', 'inventory', 'inventoryCycle'];
        project = data => stockData(data, req.user);
        groups = ['inventory', 'production'];
      } else if (section === 'inventory' && view === 'pos' && allowed('pos.view')) {
        keys = ['products', 'inventory', 'orders'];
        project = data => ({ shirtStock: shirtAvailability(data) });
        groups = ['inventory'];
      } else if (section === 'inventory' && view === 'master' && allowed('master.view')) {
        keys = ['materials', 'inventory', 'inventoryCycle'];
        project = data => stockData(data, req.user);
        groups = ['inventory'];
      } else if (section === 'permissions' && view === 'master' && allowed('users.manage')) {
        keys = ['users'];
        project = data => ({ users: data.users.filter(user => !user.deletedAt).map(user => publicUser(user)) });
        groups = ['permissions'];
      } else {
        return res.status(403).json({ error: 'Anda tidak memiliki akses memperbarui bagian ini.' });
      }
      const { data, meta } = await store.readRevisionSnapshot(keys, {
        hydrate: section === 'catalog', shirtOrders: section === 'inventory' && view === 'pos'
      });
      res.json({ data: await project(data), revision: revisionMetadata(meta, groups, appVersion) });
    } catch (error) { next(error); }
  });
}
