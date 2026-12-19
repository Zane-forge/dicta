import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppColumns } from "../../components/AppColumns";
import { Button } from "../../components/Button";
import { GlassDropdownMenu, type GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { GlassPopover } from "../../components/GlassPopover";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { MarqueeText } from "../../components/MarqueeText";
import { ScrollArea } from "../../components/ScrollArea";
import { copy } from "../../copy";
import type { NotebookTab } from "../../lib/notebook";
import { ClearIcon, SearchIcon } from "./icons";
import styles from "./NotebookShell.module.css";

export interface NotebookListRowData {
  id: string;
  primary: string;
  secondary?: ReactNode;
  muted?: boolean;
  multiline?: boolean;
}

const TAB_OPTIONS: readonly GlassTabOption<NotebookTab>[] = [
  { value: "word", label: copy.notebookWords },
  { value: "sentence", label: copy.notebookSentences },
  { value: "paper", label: copy.notebookPapers },
];

export function NotebookShell({
  sidebar,
  headerAction,
  tab,
  onTabChange,
  filterAriaLabel,
  filterLabel,
  filterValue,
  filterItems,
  onFilterChange,
  searchQuery,
  onSearchChange,
  listLoading,
  listEmptyText,
  listRows,
  selectedId,
  onSelect,
  listScrollKey,
  restoreScrollTop,
  onScrollTopChange,
  detailTitle,
  detailAction,
  detailBody,
  detailEmptyText,
  detailEmptyContent,
  detailScrollKey,
  listPreface,
  listCollapsible = false,
  listCollapsed = false,
  onToggleListCollapsed,
}: {
  sidebar: ReactNode;
  headerAction: ReactNode;
  tab: NotebookTab;
  onTabChange: (tab: NotebookTab) => void;
  filterAriaLabel: string;
  filterLabel: string;
  filterValue: string;
  filterItems: readonly GlassMenuEntry[];
  onFilterChange: (value: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  listLoading: boolean;
  listEmptyText: string;
  listRows: readonly NotebookListRowData[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  listScrollKey: string;
  restoreScrollTop: number;
  onScrollTopChange: (top: number) => void;
  detailTitle: ReactNode;
  detailAction?: ReactNode;
  detailBody: ReactNode | null;
  detailEmptyText: string;
  detailEmptyContent?: ReactNode;
  detailScrollKey: string;
  listPreface?: ReactNode;
  listCollapsible?: boolean;
  listCollapsed?: boolean;
  onToggleListCollapsed?: () => void;
}) {
  const [searchOpen, setSearchOpen] = useState(() => searchQuery.length > 0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSearchOpen(searchQuery.length > 0);
  }, [tab]);

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const showSearchInput = searchOpen || searchQuery.length > 0;

  return (
    <AppColumns
      layout="detail"
      sidebar={sidebar}
      main={
        <>
          <header className={styles.header}>
            <h1 className={styles.title}>{copy.notebookTitle}</h1>
            {headerAction}
          </header>

          <div className={styles.tabs}>
            <GlassTabs
              label={copy.notebookTabLabel}
              value={tab}
              options={TAB_OPTIONS}
              onChange={onTabChange}
              size="md"
              fullWidth
            />
          </div>

          {listPreface ? <div className={styles.preface}>{listPreface}</div> : null}

          <div className={listCollapsible && listCollapsed ? `${styles.listCard} ${styles.listCardCollapsed}` : styles.listCard}>
            <GlassPopover padding="none" fill={!(listCollapsible && listCollapsed)}>
              <section className={styles.listPane}>
                <div className={listCollapsible && listCollapsed ? `${styles.toolbar} ${styles.toolbarCollapsed}` : styles.toolbar}>
                  <div className={styles.toolbarLeft}>
                    <GlassDropdownMenu
                      ariaLabel={filterAriaLabel}
                      label={filterLabel}
                      value={filterValue}
                      items={filterItems}
                      onSelect={(next) => {
                        onFilterChange(next);
                        if (listCollapsible && listCollapsed && onToggleListCollapsed) onToggleListCollapsed();
                      }}
                      align="start"
                    />
                    {listCollapsible && listCollapsed ? (
                      <span className={styles.collapsedHint}>{copy.notebookWordsHiddenHint}</span>
                    ) : null}
                  </div>
                  <div className={styles.toolbarRight}>
                    {showSearchInput && !(listCollapsible && listCollapsed) ? (
                      <div className={styles.searchBox}>
                        <span className={styles.searchGlyph} aria-hidden>
                          <SearchIcon />
                        </span>
                        <input
                          ref={inputRef}
                          type="search"
                          className={styles.searchInput}
                          value={searchQuery}
                          placeholder={copy.notebookSearchPlaceholder}
                          aria-label={copy.notebookSearchLabel}
                          onChange={(event) => onSearchChange(event.target.value)}
                        />
                        <Button
                          variant="text"
                          size="compact"
                          className={styles.iconBtn}
                          aria-label={copy.notebookSearchClear}
                          onClick={() => {
                            onSearchChange("");
                            setSearchOpen(false);
                          }}
                        >
                          <ClearIcon />
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="text"
                        size="compact"
                        className={styles.iconBtn}
                        aria-label={copy.notebookSearchLabel}
                        onClick={() => {
                          if (listCollapsible && listCollapsed && onToggleListCollapsed) onToggleListCollapsed();
                          setSearchOpen(true);
                        }}
                      >
                        <SearchIcon />
                      </Button>
                    )}
                    {listCollapsible && onToggleListCollapsed ? (
                      <Button
                        variant="text"
                        size="compact"
                        className={styles.collapseBtn}
                        aria-expanded={!listCollapsed}
                        onClick={onToggleListCollapsed}
                      >
                        {listCollapsed ? copy.notebookWordsExpand : copy.notebookWordsCollapse}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {listCollapsible && listCollapsed ? null : (
                <ScrollArea
                  className={styles.scroller}
                  resetKey={listScrollKey}
                  restoreScrollTop={restoreScrollTop}
                  onScrollTopChange={onScrollTopChange}
                >
                  {listLoading && listRows.length === 0 ? (
                    <p className={styles.empty}>{copy.notebookLoading}</p>
                  ) : listRows.length === 0 ? (
                    <p className={styles.empty}>{listEmptyText}</p>
                  ) : (
                    <ul className={styles.items}>
                      {listRows.map((row) => {
                        const active = row.id === selectedId;
                        const marqueeOn = active || hoveredId === row.id;
                        return (
                          <li
                            key={row.id}
                            className={styles.item}
                            onMouseEnter={() => setHoveredId(row.id)}
                            onMouseLeave={() => setHoveredId((prev) => (prev === row.id ? null : prev))}
                            onFocus={() => setHoveredId(row.id)}
                            onBlur={() => setHoveredId((prev) => (prev === row.id ? null : prev))}
                          >
                            <Button
                              variant="text"
                              selected={active}
                              className={styles.row}
                              onClick={() => onSelect(row.id)}
                            >
                              <span className={styles.rowBody}>
                                {row.multiline ? (
                                  <span
                                    className={`${styles.primary} ${styles.multiline} ${row.muted ? styles.muted : ""}`}
                                  >
                                    {row.primary}
                                  </span>
                                ) : (
                                  <MarqueeText
                                    text={row.primary}
                                    active={marqueeOn}
                                    className={`${styles.primary} ${row.muted ? styles.muted : ""}`}
                                  />
                                )}
                                {row.secondary ? <span className={styles.secondary}>{row.secondary}</span> : null}
                              </span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </ScrollArea>
                )}
              </section>
            </GlassPopover>
          </div>
        </>
      }
      aside={
        <GlassPopover padding="none" fill>
          {detailBody ? (
            <section className={styles.detailPane}>
              <header className={styles.detailHead}>
                <h2 className={styles.detailTitle}>{detailTitle}</h2>
                {detailAction ? <div className={styles.detailAction}>{detailAction}</div> : null}
              </header>
              <ScrollArea className={styles.detailScroll} resetKey={detailScrollKey}>
                <div className={styles.detailBody}>{detailBody}</div>
              </ScrollArea>
            </section>
          ) : (
            <div className={styles.detailEmpty}>
              {listLoading ? (
                <p className={styles.empty}>{copy.notebookLoading}</p>
              ) : listCollapsible && listCollapsed ? (
                <div className={styles.spoilerState}>
                  <p className={styles.spoilerTitle}>{copy.notebookWordsHiddenTitle}</p>
                  <p className={styles.spoilerBadge}>
                    <span>{copy.notebookWordsHiddenSubtitle}</span>
                    <span className={styles.spoilerEmoji} aria-hidden="true">
                      {copy.notebookWordsHiddenEmoji}
                    </span>
                  </p>
                </div>
              ) : detailEmptyContent ? (
                detailEmptyContent
              ) : (
                <p className={styles.empty}>{detailEmptyText}</p>
              )}
            </div>
          )}
        </GlassPopover>
      }
    />
  );
}
