import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, MoreVertical, Plus, Trash2 } from 'lucide-react';
import {
  getCateringMenuDefinition,
  type CateringMenuModality,
  type CateringMenuVendorKey,
} from '../../data/cateringMenus';

const NO_CHECKBOX_SECTION_IDS = new Set([
  'madero_formal_frios',
  'madero_formal_calientes',
  'madero_cocktail_frios',
  'madero_cocktail_calientes',
  'meet_formal_frios',
  'meet_formal_calientes',
  'meet_cocktail_frios',
  'meet_cocktail_calientes',
]);

const PEPI_QUANTITY_SECTION_IDS = new Set([
  'pepi_perniles',
  'pepi_braseados',
  'pepi_tablas_canastas_item',
]);

interface CateringMenuViewProps {
  vendorKey: CateringMenuVendorKey;
  vendorName: string;
  selectedModality: '' | CateringMenuModality;
  selectedItems: string[];
  itemComments?: Record<string, string>;
  itemQuantities?: Record<string, number>;
  canEdit: boolean;
  onAutoSave: (patch: {
    selectedModality?: '' | CateringMenuModality;
    selectedItems?: string[];
  }) => Promise<void>;
  onSaveExt?: (patch: {
    itemComments?: Record<string, string | null>;
    itemQuantities?: Record<string, number>;
  }) => Promise<void>;
}

export const CateringMenuView: React.FC<CateringMenuViewProps> = ({
  vendorKey,
  vendorName,
  selectedModality: serverModality,
  selectedItems: serverItems,
  itemComments: serverComments = {},
  itemQuantities: serverQuantities = {},
  canEdit,
  onAutoSave,
  onSaveExt,
}) => {
  const isSingleMenu = vendorKey === 'pepi';
  const [modality, setModality] = useState<'' | CateringMenuModality>(serverModality);
  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set(serverItems));
  const [comments, setComments] = useState<Record<string, string>>(() => ({ ...serverComments }));
  const [quantities, setQuantities] = useState<Record<string, number>>(() => ({ ...serverQuantities }));
  const [openCommentSections, setOpenCommentSections] = useState<Set<string>>(() => new Set());
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  const [saving, setSaving] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [modalityMenuOpen, setModalityMenuOpen] = useState(false);
  const modalityMenuRef = useRef<HTMLDivElement | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const selectedRef = useRef<Set<string>>(new Set(serverItems));
  const pendingSavesRef = useRef(0);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const commentTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!modalityMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (modalityMenuRef.current && !modalityMenuRef.current.contains(e.target as Node)) {
        setModalityMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [modalityMenuOpen]);

  useEffect(() => {
    setModality(serverModality);
  }, [serverModality, vendorKey]);

  useEffect(() => {
    if (pendingSavesRef.current > 0) return;
    const next = new Set(serverItems);
    selectedRef.current = next;
    setSelectedSet(next);
  }, [serverItems, vendorKey]);

  useEffect(() => {
    if (pendingSavesRef.current > 0) return;
    setComments({ ...serverComments });
  }, [serverComments, vendorKey]);

  useEffect(() => {
    if (pendingSavesRef.current > 0) return;
    setQuantities({ ...serverQuantities });
  }, [serverQuantities, vendorKey]);

  useEffect(() => {
    const timers = commentTimersRef.current;
    return () => {
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
      Object.values(timers).forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const menuDef = useMemo(
    () => getCateringMenuDefinition(vendorKey, isSingleMenu ? undefined : modality),
    [vendorKey, isSingleMenu, modality]
  );

  const flashSaved = () => {
    setSavedJustNow(true);
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedJustNow(false), 1800);
  };

  const enqueueSave = (fn: () => Promise<void>, rollback?: () => void) => {
    setSaveError('');
    pendingSavesRef.current += 1;
    setSaving(true);
    saveChainRef.current = saveChainRef.current
      .then(async () => {
        await fn();
        flashSaved();
      })
      .catch((err) => {
        if (rollback) rollback();
        setSaveError(err instanceof Error ? err.message : 'No se pudo guardar el cambio.');
      })
      .finally(() => {
        pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
        setSaving(pendingSavesRef.current > 0);
      });
  };

  const handleSelectModality = (next: CateringMenuModality) => {
    if (!canEdit || isSingleMenu || next === modality) return;
    const prev = modality;
    setModality(next);
    enqueueSave(
      () => onAutoSave({ selectedModality: next }),
      () => setModality(prev)
    );
  };

  const handleToggleItem = (itemId: string, exclusiveItemIds?: string[]) => {
    if (!canEdit) return;
    const prev = new Set(selectedRef.current);
    const next = new Set(selectedRef.current);
    if (next.has(itemId)) {
      next.delete(itemId);
    } else {
      if (exclusiveItemIds && exclusiveItemIds.length > 0) {
        for (const otherId of exclusiveItemIds) {
          next.delete(otherId);
        }
      }
      next.add(itemId);
    }
    selectedRef.current = next;
    setSelectedSet(next);
    const snapshot = Array.from(next);
    enqueueSave(
      () => onAutoSave({ selectedItems: snapshot }),
      () => {
        selectedRef.current = prev;
        setSelectedSet(prev);
      }
    );
  };

  const handleChangeQuantity = (itemId: string, delta: number) => {
    if (!canEdit || !onSaveExt) return;
    const current = quantities[itemId] ?? 0;
    const nextVal = Math.max(0, current + delta);
    if (nextVal === current && itemId in quantities) return;
    const prevQuantities = { ...quantities };
    setQuantities((prev) => ({ ...prev, [itemId]: nextVal }));
    enqueueSave(
      () => onSaveExt({ itemQuantities: { [itemId]: nextVal } }),
      () => setQuantities(prevQuantities)
    );
  };

  const saveSectionComment = (sectionId: string, rawText: string) => {
    if (!canEdit || !onSaveExt) return;
    const trimmed = rawText.trim();
    const prevComments = { ...comments };
    if (!trimmed) {
      setComments((prev) => {
        const copy = { ...prev };
        delete copy[sectionId];
        return copy;
      });
      enqueueSave(
        () => onSaveExt({ itemComments: { [sectionId]: null } }),
        () => setComments(prevComments)
      );
      return;
    }
    setComments((prev) => ({ ...prev, [sectionId]: trimmed }));
    enqueueSave(
      () => onSaveExt({ itemComments: { [sectionId]: trimmed } }),
      () => setComments(prevComments)
    );
  };

  const handleCommentDraftChange = (sectionId: string, value: string) => {
    setCommentDrafts((prev) => ({ ...prev, [sectionId]: value }));
    if (commentTimersRef.current[sectionId]) {
      window.clearTimeout(commentTimersRef.current[sectionId]);
    }
    commentTimersRef.current[sectionId] = window.setTimeout(() => {
      saveSectionComment(sectionId, value);
    }, 650);
  };

  const handleOpenCommentInput = (sectionId: string) => {
    setCommentDrafts((prev) => ({
      ...prev,
      [sectionId]: prev[sectionId] !== undefined ? prev[sectionId] : comments[sectionId] || '',
    }));
    setOpenCommentSections((prev) => {
      const next = new Set(prev);
      next.add(sectionId);
      return next;
    });
  };

  const handleCloseCommentInput = (sectionId: string, flush = false) => {
    if (commentTimersRef.current[sectionId]) {
      window.clearTimeout(commentTimersRef.current[sectionId]);
    }
    const draft = commentDrafts[sectionId] ?? comments[sectionId] ?? '';
    if (flush) saveSectionComment(sectionId, draft);
    setOpenCommentSections((prev) => {
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
  };

  const handleDeleteComment = (sectionId: string) => {
    if (commentTimersRef.current[sectionId]) {
      window.clearTimeout(commentTimersRef.current[sectionId]);
    }
    setCommentDrafts((prev) => {
      const copy = { ...prev };
      delete copy[sectionId];
      return copy;
    });
    setOpenCommentSections((prev) => {
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
    saveSectionComment(sectionId, '');
  };

  const selectedSummary = useMemo(() => {
    if (!menuDef) return [];
    const entries: {
      sectionId: string;
      groupTitle?: string;
      title: string;
      isGroup: boolean;
      note?: string;
      items: { id: string; label: string; qty?: number; pendingQty?: boolean }[];
    }[] = [];

    for (const section of menuDef.sections) {
      const isQtySection = vendorKey === 'pepi' && PEPI_QUANTITY_SECTION_IDS.has(section.id);
      if (isQtySection) {
        const activeItems = section.items
          .filter((item) => (quantities[item.id] ?? 0) > 0 || (selectedSet.has(item.id) && !(item.id in quantities)))
          .map((item) => {
            const hasQty = item.id in quantities;
            return {
              id: item.id,
              label: item.title ? item.title : item.description,
              qty: hasQty ? quantities[item.id] : undefined,
              pendingQty: selectedSet.has(item.id) && !hasQty,
            };
          });
        if (activeItems.length > 0) {
          entries.push({
            sectionId: section.id,
            groupTitle: section.groupTitle,
            title: section.title,
            isGroup: false,
            items: activeItems,
          });
        }
      } else if (section.selectableAsGroup) {
        const groupKey = section.groupSelectionId || `${section.id}_group`;
        if (selectedSet.has(groupKey)) {
          entries.push({
            sectionId: section.id,
            groupTitle: section.groupTitle,
            title: section.title,
            isGroup: true,
            note: section.note,
            items: [],
          });
        }
      } else {
        const checkedItems = section.items
          .filter((item) => selectedSet.has(item.id))
          .map((item) => ({
            id: item.id,
            label: item.title ? item.title : item.description,
          }));
        if (checkedItems.length > 0) {
          entries.push({
            sectionId: section.id,
            groupTitle: section.groupTitle,
            title: section.title,
            isGroup: false,
            items: checkedItems,
          });
        }
      }
    }
    return entries;
  }, [menuDef, selectedSet, quantities, vendorKey]);

  const totalSelectedCount = useMemo(
    () =>
      selectedSummary.reduce(
        (acc, entry) => acc + (entry.isGroup ? 1 : entry.items.length),
        0
      ),
    [selectedSummary]
  );

  return (
    <div className="space-y-6">
      {/* Modality question shown only the first time */}
      {!isSingleMenu && !modality && (
        <div className="rounded-2xl border border-[#E4E6E3] bg-[#F7F8F5] px-4 py-4 sm:px-6 sm:py-5">
          {canEdit ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <p className="text-sm sm:text-base font-medium text-[#111111]">
                  ¿Qué modalidad de menú desean?
                </p>
                <p className="text-xs text-[#525550]">
                  Al elegir una opción se despliega el menú completo de {vendorName}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: 'formal', label: 'Formal' },
                    { id: 'cocktail', label: 'Cocktail' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectModality(opt.id)}
                    className="inline-flex items-center justify-center rounded-xl border border-[#D2D6D0] bg-white px-5 py-2.5 text-xs sm:text-sm font-medium text-[#111111] transition min-w-[104px] hover:border-[#6F7E60] hover:bg-[#F1F3EE]"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs sm:text-sm text-[#525550]">Modalidad de menú</p>
              <span className="text-xs text-[#727570]">Sin definir todavía</span>
            </div>
          )}
        </div>
      )}

      {saveError && (
        <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-2.5 text-xs text-[#8F3D38]">
          {saveError}
        </div>
      )}

      {menuDef && (
        <div className="space-y-6">
          {/* Header title */}
          <div className="flex items-center justify-between gap-3 border-b border-[#E4E6E3] pb-3">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
              <h4 className="text-base sm:text-lg font-medium tracking-[-0.01em] text-[#111111]">
                {menuDef.vendorLabel}
              </h4>
              {menuDef.modalityLabel && (
                <span className="text-xs sm:text-sm italic text-[#5A684C]">
                  {menuDef.modalityLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canEdit && (saving || savedJustNow) && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5A684C]">
                  {!saving && <Check className="h-3 w-3" />}
                  <span>{saving ? 'Guardando...' : 'Guardado'}</span>
                </span>
              )}

              {canEdit && !isSingleMenu && modality && (
                <div className="relative" ref={modalityMenuRef}>
                  <button
                    type="button"
                    onClick={() => setModalityMenuOpen((v) => !v)}
                    aria-label="Opciones de modalidad de menú"
                    aria-expanded={modalityMenuOpen}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-transparent text-[#525550] hover:border-[#E4E6E3] hover:bg-[#F4F5F4] hover:text-[#111111] transition"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                  {modalityMenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-52 rounded-xl border border-[#E4E6E3] bg-white p-1.5 shadow-lg z-30">
                      <p className="px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-[#727570]">
                        Cambiar modalidad
                      </p>
                      {(
                        [
                          { id: 'formal', label: 'Formal' },
                          { id: 'cocktail', label: 'Cocktail' },
                        ] as const
                      ).map((opt) => {
                        const isCurrent = modality === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setModalityMenuOpen(false);
                              handleSelectModality(opt.id);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                              isCurrent
                                ? 'bg-[#F1F3EE] font-medium text-[#111111]'
                                : 'text-[#232323] hover:bg-[#F4F5F4]'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {isCurrent && <Check className="h-3.5 w-3.5 text-[#5A684C]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {menuDef.sections.map((section) => {
            const hideCheckboxes =
              (vendorKey === 'meet' || vendorKey === 'madero') &&
              NO_CHECKBOX_SECTION_IDS.has(section.id);
            const isQtySection =
              vendorKey === 'pepi' && PEPI_QUANTITY_SECTION_IDS.has(section.id);
            const isGroup = Boolean(section.selectableAsGroup);
            const groupKey = section.groupSelectionId || `${section.id}_group`;
            const groupChecked = isGroup && !hideCheckboxes ? selectedSet.has(groupKey) : false;
            const groupCheckboxId = `menu_grp_${vendorKey}_${section.id}_${groupKey}`;

            const savedComment = comments[section.id] || '';
            const isCommentOpen = openCommentSections.has(section.id);
            const commentDraft =
              commentDrafts[section.id] !== undefined ? commentDrafts[section.id] : savedComment;

            return (
              <section key={section.id} className="space-y-2">
                {section.groupTitle && (
                  <p className="pt-2 text-xs font-semibold uppercase tracking-[0.08em] text-[#111111]">
                    {section.groupTitle}
                  </p>
                )}

                <div
                  className={`rounded-2xl border border-[#E4E6E3] overflow-hidden transition-colors ${
                    isGroup && groupChecked ? 'bg-[#F1F3EE]/35' : 'bg-white'
                  }`}
                >
                  {isGroup && !hideCheckboxes ? (
                    <label
                      htmlFor={groupCheckboxId}
                      className={`flex items-start justify-between gap-4 border-b border-[#E4E6E3] px-4 py-3 sm:px-5 transition-colors ${
                        groupChecked ? 'bg-[#F1F3EE]/70' : 'bg-[#F4F5F4]/60'
                      } ${canEdit ? 'cursor-pointer hover:bg-[#F1F3EE]/80' : 'cursor-default'}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h5 className="text-xs sm:text-[13px] font-semibold uppercase tracking-[0.04em] text-[#5A684C]">
                            {section.title}
                          </h5>
                          {section.subtitle && (
                            <span className="text-xs italic text-[#525550]">
                              ({section.subtitle})
                            </span>
                          )}
                        </div>
                        {section.note && (
                          <p className="mt-1 text-xs font-medium text-[#232323]">{section.note}</p>
                        )}
                      </div>

                      <div className="pt-0.5 shrink-0">
                        <input
                          id={groupCheckboxId}
                          type="checkbox"
                          checked={groupChecked}
                          disabled={!canEdit}
                          onChange={() => handleToggleItem(groupKey)}
                          className={`h-4 w-4 rounded-[3px] border border-[#B8BEB4] accent-[#5A684C] ${
                            canEdit
                              ? 'cursor-pointer'
                              : 'cursor-default pointer-events-none opacity-90'
                          }`}
                        />
                      </div>
                    </label>
                  ) : (
                    <div className="border-b border-[#E4E6E3] bg-[#F4F5F4]/60 px-4 py-3 sm:px-5">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <h5 className="text-xs sm:text-[13px] font-semibold uppercase tracking-[0.04em] text-[#5A684C]">
                          {section.title}
                        </h5>
                        {section.subtitle && (
                          <span className="text-xs italic text-[#525550]">
                            ({section.subtitle})
                          </span>
                        )}
                      </div>
                      {section.note && (
                        <p className="mt-1 text-xs font-medium text-[#232323]">{section.note}</p>
                      )}
                    </div>
                  )}

                  {isGroup ? (
                    <ul className="px-4 py-3 sm:px-5 sm:py-3.5 space-y-1.5">
                      {section.items.map((item) => (
                        <li
                          key={`${section.id}_${item.id}`}
                          className="flex items-start gap-2 text-xs sm:text-[13px] text-[#232323] leading-relaxed"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#8D987F]"
                          />
                          <div className="min-w-0 flex-1">
                            {item.title && (
                              <span className="font-semibold text-[#111111]">{item.title}: </span>
                            )}
                            <span className="whitespace-pre-line">{item.description}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : isQtySection ? (
                    /* Item 04: Pepi integer quantity steppers for Perniles, Braseados & Tablas */
                    <ul className="divide-y divide-[#E4E6E3]">
                      {section.items.map((item) => {
                        const hasQty = item.id in quantities;
                        const qty = hasQty ? quantities[item.id] : 0;
                        const wasCheckedWithoutQty = selectedSet.has(item.id) && !hasQty;
                        const highlighted = qty > 0 || wasCheckedWithoutQty;
                        return (
                          <li
                            key={`${section.id}_${item.id}`}
                            className={`flex items-center justify-between gap-4 px-4 py-3 sm:px-5 sm:py-3.5 transition-colors ${
                              highlighted ? 'bg-[#F1F3EE]/55' : 'bg-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              {item.title && (
                                <p className="text-xs sm:text-[13px] font-semibold text-[#111111] leading-snug">
                                  {item.title}
                                </p>
                              )}
                              <p className="text-xs sm:text-[13px] text-[#232323] leading-relaxed whitespace-pre-line">
                                {item.description}
                              </p>
                              {wasCheckedWithoutQty && (
                                <p className="text-[11px] font-medium text-[#8A6823]">
                                  Falta definir cantidad (estaba seleccionado previamente)
                                </p>
                              )}
                            </div>

                            <div className="shrink-0">
                              {canEdit ? (
                                <div className="inline-flex items-center gap-1 rounded-full border border-[#D2D6D0] bg-white px-1 py-0.5">
                                  <button
                                    type="button"
                                    disabled={qty <= 0}
                                    onClick={() => handleChangeQuantity(item.id, -1)}
                                    aria-label="Disminuir cantidad"
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[#232323] hover:bg-[#F1F3EE] disabled:opacity-35"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <span className="min-w-[26px] text-center text-xs font-semibold tabular-nums text-[#111111]">
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleChangeQuantity(item.id, 1)}
                                    aria-label="Aumentar cantidad"
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[#232323] hover:bg-[#F1F3EE]"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-[#E4E6E3] bg-[#F8F9F7] px-3 py-1 text-xs font-semibold tabular-nums text-[#111111]">
                                  {qty}
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <ul className="divide-y divide-[#E4E6E3]">
                      {section.items.map((item) => {
                        const checked = selectedSet.has(item.id);
                        const checkboxId = `menu_chk_${vendorKey}_${section.id}_${item.id}`;
                        return (
                          <li
                            key={`${section.id}_${item.id}`}
                            className={`transition-colors ${
                              checked && !hideCheckboxes ? 'bg-[#F1F3EE]/55' : 'bg-white'
                            } ${canEdit && !hideCheckboxes ? 'hover:bg-[#F7F8F5]' : ''}`}
                          >
                            <label
                              htmlFor={hideCheckboxes ? undefined : checkboxId}
                              className={`flex items-start justify-between gap-4 px-4 py-3 sm:px-5 sm:py-3.5 ${
                                canEdit && !hideCheckboxes ? 'cursor-pointer' : 'cursor-default'
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                {item.title && (
                                  <p className="text-xs sm:text-[13px] font-semibold text-[#111111] leading-snug">
                                    {item.title}
                                  </p>
                                )}
                                <p className="text-xs sm:text-[13px] text-[#232323] leading-relaxed whitespace-pre-line">
                                  {item.description}
                                </p>
                              </div>

                              {!hideCheckboxes && (
                                <div className="pt-0.5 shrink-0">
                                  <input
                                    id={checkboxId}
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!canEdit}
                                    onChange={() =>
                                      handleToggleItem(
                                        item.id,
                                        section.singleSelect || /\bprincipal\b/i.test(section.title)
                                          ? section.items.map((it) => it.id)
                                          : undefined
                                      )
                                    }
                                    className={`h-4 w-4 rounded-[3px] border border-[#B8BEB4] accent-[#5A684C] ${
                                      canEdit
                                        ? 'cursor-pointer'
                                        : 'cursor-default pointer-events-none opacity-90'
                                    }`}
                                  />
                                </div>
                              )}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Item 02: Per-section comment control (zero empty space reserved when empty & closed) */}
                {isCommentOpen && canEdit ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <input
                      type="text"
                      autoFocus
                      value={commentDraft}
                      maxLength={1000}
                      onChange={(e) => handleCommentDraftChange(section.id, e.target.value)}
                      onBlur={() => handleCloseCommentInput(section.id, true)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleCloseCommentInput(section.id, true);
                        } else if (e.key === 'Escape') {
                          handleCloseCommentInput(section.id, false);
                        }
                      }}
                      placeholder="Escribí un comentario para este recuadro..."
                      className="h-8 flex-1 rounded-full border border-[#D2D6D0] bg-white px-3.5 text-xs text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
                    />
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleDeleteComment(section.id);
                      }}
                      aria-label="Eliminar comentario"
                      className="rounded-full p-1.5 text-[#727570] hover:bg-[#FDF2F1] hover:text-[#8F3D38]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : savedComment ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E6E3] bg-[#F8F9F7] px-3 py-1.5 text-xs">
                    <p className="text-[#232323] min-w-0 flex-1 break-words">{savedComment}</p>
                    {canEdit && onSaveExt && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenCommentInput(section.id)}
                          className="text-[11px] font-medium text-[#5A684C] hover:underline"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(section.id)}
                          aria-label="Eliminar comentario"
                          className="text-[#727570] hover:text-[#8F3D38]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ) : canEdit && onSaveExt ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => handleOpenCommentInput(section.id)}
                      className="text-[11px] font-medium text-[#727570] hover:text-[#5A684C] transition"
                    >
                      + Agregar comentario
                    </button>
                  </div>
                ) : null}
              </section>
            );
          })}

          {/* Summary of checked items & quantities */}
          <section className="pt-2">
            <div className="rounded-2xl border border-[#D2D6D0] bg-[#F7F8F5] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E6E3] px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h5 className="text-xs sm:text-[13px] font-semibold uppercase tracking-[0.04em] text-[#111111]">
                    Resumen del menú seleccionado
                  </h5>
                  {menuDef.modalityLabel && (
                    <span className="text-xs italic text-[#5A684C]">
                      {menuDef.vendorLabel} · {menuDef.modalityLabel}
                    </span>
                  )}
                  {!menuDef.modalityLabel && (
                    <span className="text-xs italic text-[#5A684C]">{menuDef.vendorLabel}</span>
                  )}
                </div>
                <span className="text-xs text-[#525550] tabular-nums">
                  {totalSelectedCount === 0
                    ? 'Sin selecciones'
                    : totalSelectedCount === 1
                    ? '1 opción seleccionada'
                    : `${totalSelectedCount} opciones seleccionadas`}
                </span>
              </div>

              {selectedSummary.length === 0 ? (
                <p className="px-4 py-4 sm:px-5 text-xs text-[#727570]">
                  Todavía no hay opciones marcadas en este menú.
                </p>
              ) : (
                <div className="divide-y divide-[#E4E6E3] bg-white">
                  {selectedSummary.map((entry) => (
                    <div key={entry.sectionId} className="px-4 py-3 sm:px-5 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#5A684C]">
                        {entry.title}
                      </p>
                      {entry.isGroup ? (
                        <div className="flex items-start gap-2 text-xs sm:text-[13px] text-[#111111]">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5A684C]" />
                          <div className="min-w-0 flex-1">
                            <span>Conjunto completo incluido</span>
                            {entry.note && (
                              <span className="text-[#525550]">
                                {' '}
                                — {entry.note.replace(/\s*·?\s*Incluye:\s*$/i, '')}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <ul className="space-y-1">
                          {entry.items.map((item) => (
                            <li
                              key={`${entry.sectionId}_sum_${item.id}`}
                              className="flex items-start gap-2 text-xs sm:text-[13px] text-[#111111] leading-snug"
                            >
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5A684C]" />
                              <span className="min-w-0 flex-1">
                                {item.label}
                                {typeof item.qty === 'number' && (
                                  <span className="ml-2 font-semibold text-[#5A684C] tabular-nums">
                                    × {item.qty}
                                  </span>
                                )}
                                {item.pendingQty && (
                                  <span className="ml-2 text-[11px] font-medium text-[#8A6823]">
                                    (Falta definir cantidad)
                                  </span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
