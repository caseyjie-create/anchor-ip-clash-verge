import { ChevronRightRounded } from '@mui/icons-material'
import { useMemo, useState } from 'react'

import type { PresetCategory } from '@/services/cmds'

import './rule-catalog.scss'

interface Props {
  categories: PresetCategory[]
  selected: string[]
  search: string
  toggle: (ids: string[]) => void
}

export function RuleCatalog({ categories, selected, search, toggle }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const selectedSet = new Set(selected)
    const firstActive = categories.find((c) =>
      c.items.some((item) => selectedSet.has(item.id)),
    )
    const initial = firstActive?.id ?? categories[0]?.id
    return initial ? new Set([initial]) : new Set()
  })
  const query = search.trim().toLowerCase()
  const checked = new Set(selected)
  const matches = useMemo(
    () =>
      categories
        .map((category) => {
          const items =
            !query || category.title.toLowerCase().includes(query)
              ? category.items
              : category.items.filter((item) =>
                  [
                    item.name,
                    item.note,
                    item.defaultChecked && '推荐',
                    ...item.domains,
                    ...(item.cidrs ?? []),
                    ...(item.processNames ?? []),
                  ].some(
                    (field) => field && field.toLowerCase().includes(query),
                  ),
                )
          return { category, items }
        })
        .filter(({ items }) => items.length),
    [categories, query],
  )

  if (!matches.length)
    return <div role="status">没有匹配的规则，请换个名称、域名或进程名。</div>
  return (
    <div className="rule-catalog">
      {matches.map(({ category, items }) => {
        const count = category.items.filter((item) =>
          checked.has(item.id),
        ).length
        const all = items.every((item) => checked.has(item.id))
        const action = query ? '匹配项' : '本组'
        return (
          <RuleSection
            key={JSON.stringify([category.id, query])}
            category={category}
            count={count}
            open={expanded.has(category.id)}
            searching={!!query}
            onExpand={() =>
              setExpanded((previous) => {
                const next = new Set(previous)
                if (next.has(category.id)) next.delete(category.id)
                else next.add(category.id)
                return next
              })
            }
          >
            <div className="rule-actions">
              <span>
                {query && `匹配 ${items.length} 项 `}
                {category.desc}
              </span>
              <button
                type="button"
                onClick={() => toggle(items.map((i) => i.id))}
              >
                {all ? '取消' : '选中'}
                {action}
              </button>
            </div>
            <div className="rule-options">
              {items.map((item) => {
                const targets = [...item.domains, ...(item.cidrs ?? [])]
                const match =
                  query &&
                  [...targets, ...(item.processNames ?? [])].find((text) =>
                    text.toLowerCase().includes(query),
                  )
                return (
                  <label
                    key={item.id}
                    title={[item.name, ...targets].join('\n')}
                  >
                    <input
                      type="checkbox"
                      checked={checked.has(item.id)}
                      onChange={() => toggle([item.id])}
                    />
                    <span className="rule-info">
                      <span className="rule-name">{item.name}</span>
                      <span className="rule-meta">
                        {item.defaultChecked && (
                          <span className="route-tag">推荐</span>
                        )}
                        {item.note && (
                          <span className="route-tag caution">{item.note}</span>
                        )}
                        <span className="rule-target">
                          {match || targets[0]}
                        </span>
                        <span>
                          {item.domains.length} 域名
                          {item.cidrs?.length
                            ? ` + ${item.cidrs.length} 网段`
                            : ''}
                        </span>
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          </RuleSection>
        )
      })}
    </div>
  )
}

function RuleSection({
  category,
  count,
  open,
  searching,
  onExpand,
  children,
}: {
  category: PresetCategory
  count: number
  open: boolean
  searching: boolean
  onExpand: () => void
  children: React.ReactNode
}) {
  const [folded, setFolded] = useState(false)
  const visible = searching ? !folded : open
  return (
    <section>
      <button
        type="button"
        className="rule-heading"
        aria-expanded={visible}
        onClick={searching ? () => setFolded(!folded) : onExpand}
      >
        <ChevronRightRounded fontSize="small" />
        <span>{category.title}</span>
        <span className={count ? 'rule-count active' : 'rule-count'}>
          已选 {count}
        </span>
      </button>
      {visible && <div className="rule-detail">{children}</div>}
    </section>
  )
}
