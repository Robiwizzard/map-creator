import { useState } from 'react';
import { t } from '../i18n';
import { buildTree, type TreeNode } from '../model/tree';
import type { MapKind, Project } from '../model/types';

export const KIND_ICONS: Record<MapKind, string> = {
  world: '\u{1F30D}',
  continent: '\u{1F5FA}',
  settlement: '\u{1F3D8}',
  battlemap: '⚔',
};
const KINDS: MapKind[] = ['world', 'continent', 'settlement', 'battlemap'];

interface Props {
  project: Project;
  activeId: string;
  onOpen(id: string): void;
  onCreate(input: { name: string; kind: MapKind; parent: string }): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
  /** View mode: browse only, no create/rename/delete. */
  readOnly?: boolean;
  /** Ids of maps flagged "parent changed" (badge in the tree). */
  flagged?: ReadonlySet<string>;
}

type Editing = { type: 'new'; parent: string } | { type: 'rename'; id: string } | null;

export function MapTree({
  project,
  activeId,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  readOnly,
  flagged,
}: Props) {
  const [selected, setSelected] = useState(activeId);
  const [editing, setEditing] = useState<Editing>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<MapKind>('battlemap');

  const selectedRef = project.maps.find((m) => m.id === selected) ?? project.maps[0];
  const isRoot = selectedRef?.id === project.rootMap;

  const startNew = (parent: string) => {
    setName('');
    setEditing({ type: 'new', parent });
  };
  const startRename = () => {
    setName(selectedRef.name);
    setEditing({ type: 'rename', id: selectedRef.id });
  };
  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || !editing) return;
    if (editing.type === 'new') onCreate({ name: trimmed, kind, parent: editing.parent });
    else onRename(editing.id, trimmed);
    setEditing(null);
  };
  const confirmDelete = () => {
    if (window.confirm(t('tree.deleteConfirm', { name: selectedRef.name }))) {
      onDelete(selectedRef.id);
    }
  };

  const render = (node: TreeNode) => (
    <li key={node.ref.id}>
      <button
        className={node.ref.id === activeId ? 'tree-node active' : 'tree-node'}
        aria-current={node.ref.id === activeId ? 'true' : undefined}
        data-selected={node.ref.id === selectedRef.id ? 'true' : undefined}
        onClick={() => {
          setSelected(node.ref.id);
          onOpen(node.ref.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (readOnly) return;
          setSelected(node.ref.id);
          startNew(node.ref.id);
        }}
      >
        <span aria-hidden="true">{KIND_ICONS[node.ref.kind]}</span> {node.ref.name}
        {flagged?.has(node.ref.id) && (
          <span
            className="parent-changed-badge"
            role="img"
            title={t('parentChanged.badge')}
            aria-label={t('parentChanged.badge')}
          >
            {' ⚠'}
          </span>
        )}
      </button>
      {node.children.length > 0 && <ul>{node.children.map(render)}</ul>}
    </li>
  );

  return (
    <nav className="sidebar" aria-label={t('tree.label')}>
      {!readOnly && (
        <div className="sidebar-toolbar">
          <button onClick={() => startNew(selectedRef.id)}>{t('tree.new')}</button>
          <button onClick={startRename}>{t('tree.rename')}</button>
          <button onClick={confirmDelete} disabled={isRoot}>
            {t('tree.delete')}
          </button>
        </div>
      )}
      {!readOnly && editing && (
        <div className="sidebar-form">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            aria-label={t('tree.nameLabel')}
            placeholder={t('tree.nameLabel')}
          />
          {editing.type === 'new' && (
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as MapKind)}
              aria-label={t('tree.kindLabel')}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`tree.kind.${k}`)}
                </option>
              ))}
            </select>
          )}
          <button onClick={submit}>{t('tree.ok')}</button>
          <button onClick={() => setEditing(null)}>{t('project.cancel')}</button>
        </div>
      )}
      <ul className="tree">{buildTree(project).map(render)}</ul>
    </nav>
  );
}
