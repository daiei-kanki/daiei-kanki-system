import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { Estimate, EstimateStatus, Customer, MaterialItem, SlipItem, AppSettings } from '../types';
import { X, Printer, Search, FileText, Trash2, CheckCircle2, XCircle, Clock, ChevronRight, Loader2, Calendar, User, MapPin, Edit3, Plus, Minus, Save, RotateCcw, Camera, Sparkles, ShoppingCart, Mail, GripVertical } from 'lucide-react';
import * as storage from '../services/firebaseService';
import { parseOrderMemo } from '../services/geminiService';
import { normalizeForSearch, filterAndSortItems, getTodayJSTString, addDaysJSTString } from '../services/searchUtils';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';

// No.105: 設定読込失敗時に古い口座番号やメールを誤印字しないよう、予備の会社情報・口座番号はハードコードしない
const EMPTY_COMPANY_INFO: AppSettings = {
  companyName: "",
  postalCode: "",
  address: "",
  phone: "",
  fax: "",
  email: "",
  invoiceNumber: "",
  categories: [],
  banks: []
};

const ESTIMATE_STATUS_META: Record<EstimateStatus, { label: string; cls: string }> = {
  pending: { label: '見積中', cls: 'bg-amber-100 text-amber-700' },
  accepted: { label: '採用', cls: 'bg-emerald-100 text-emerald-700' },
  converted: { label: '伝票変換済', cls: 'bg-blue-100 text-blue-700' },
  rejected: { label: '失注', cls: 'bg-slate-200 text-slate-600' },
};

const isEstimateExpired = (validUntil?: string): boolean => {
  if (!validUntil || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return false;
  return validUntil < getTodayJSTString();
};

const isAdjustmentRow = (item?: Partial<SlipItem>): boolean => {
  if (!item) return false;
  if ((item as any).isAdjustment) return true;
  if (item.category === '調整品目') return true;
  const name = (item.name || '').trim();
  return /(値引き|値引|破損代|破損|調整|割引)/.test(name);
};

const safeNumber = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
};

interface EstimateManagerProps {
  onClose: () => void;
  onConvertToSlip?: (items: SlipItem[], customer: string, site?: string) => void;
  masterItems: MaterialItem[];
  settings: AppSettings | null;
  customers: Customer[];
  currentCartCount?: number;
}

// Cover Page Component (Page 1)
const EstimateCoverPage = ({ estimate, isEditing, onUpdateMeta, pageTotals, settings }: {
  estimate: Estimate,
  isEditing: boolean,
  onUpdateMeta: (data: Partial<Estimate>) => void,
  pageTotals: { page: number; total: number }[],
  settings: AppSettings | null
}) => {
  const info = settings || EMPTY_COMPANY_INFO;
  const computedTotal = pageTotals.reduce((s, p) => s + p.total, 0);
  const displayTotal = computedTotal > 0 || (estimate.items || []).length > 0 ? computedTotal : Math.round(estimate.totalAmount || 0);
  const displayTax = Math.round(displayTotal * 0.1);
  const displayGrandTotal = displayTotal + displayTax;
  return (
    <div className="bg-white p-10 print:p-[15mm] text-slate-900 flex flex-col justify-between h-full w-full box-border min-h-[280mm]">
      <div className="w-full">
        <div className="flex justify-between items-end border-b-4 border-slate-900 pb-2 mb-6 print:mb-2 print:pb-1">
          <h1 className="text-3xl font-serif font-bold tracking-[0.5em]">御見積書</h1>
          <div className="text-right text-xs font-mono">
            <p>No. {estimate.slipNumber || 'EST-PENDING'}</p>
            <div className="flex items-center justify-end gap-1">
              <span>日付:</span>
              {isEditing ? (
                <input type="date" value={estimate.date} onChange={e => onUpdateMeta({ date: e.target.value })} className="border rounded px-1" />
              ) : (
                <span>{estimate.date}</span>
              )}
            </div>
            <div className={`flex items-center justify-end gap-1 font-bold ${!isEditing && isEstimateExpired(estimate.validUntil) ? 'text-rose-600' : 'text-blue-600'}`}>
              <span>有効期限:</span>
              {isEditing ? (
                <input type="date" value={estimate.validUntil} onChange={e => onUpdateMeta({ validUntil: e.target.value })} className="border rounded px-1" />
              ) : (
                <span>{estimate.validUntil}{isEstimateExpired(estimate.validUntil) && <span className="ml-1 text-[9px] bg-rose-100 text-rose-700 px-1 py-0.5 rounded no-print">期限切れ</span>}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-between mb-6 items-start print:mb-2">
          <div className="w-[60%]">
            <div className="flex items-center gap-2 mb-4">
              {isEditing ? (
                <input type="text" value={estimate.customerName} onChange={e => onUpdateMeta({ customerName: e.target.value })} className="text-2xl font-bold border-b-2 border-slate-300 focus:border-blue-500 outline-none w-full" placeholder="顧客名を入力" />
              ) : (
                <h2 className="text-2xl font-bold underline underline-offset-8 decoration-slate-300">{estimate.customerName} 御中</h2>
              )}
            </div>
            <div className="flex items-center gap-2 mb-2">
              <span className="bg-slate-800 text-white text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider shrink-0">現場</span>
              {isEditing ? (
                <input type="text" value={estimate.constructionName || ''} onChange={e => onUpdateMeta({ constructionName: e.target.value })} className="text-lg font-bold border-b border-slate-200 outline-none w-full" placeholder="現場名を入力" />
              ) : (
                <span className="text-lg font-bold">{estimate.constructionName || '一般・共通'}</span>
              )}
            </div>
            <p className="text-[10px] mt-4 text-slate-500 font-bold tracking-tight border-l-4 border-slate-200 pl-3 leading-relaxed">下記の通り、御見積り申し上げます。（表示価格は全て税抜です）</p>
          </div>
          <div className="w-[40%] text-right text-[10px] flex flex-col items-end gap-3">
            <div className="text-right leading-relaxed">
              {!settings && (
                <p className="text-[9px] text-rose-600 font-bold no-print">※会社設定が未読込のため印字を控えています</p>
              )}
              {info.companyName && <h3 className="text-sm font-bold mb-1">{info.companyName}</h3>}
              {(info.postalCode || info.address) && <p>{info.postalCode} {info.address}</p>}
              {info.phone && <p className="mt-1 font-bold">TEL: {info.phone}</p>}
              <div className="flex justify-end gap-1 mt-1 font-bold">
                <span>担当:</span>
                {isEditing ? (
                  <input type="text" value={estimate.receivingPerson || ''} onChange={e => onUpdateMeta({ receivingPerson: e.target.value })} className="border rounded px-1 w-24" placeholder="担当者" />
                ) : (
                  <span>{estimate.receivingPerson || '本部'}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Page Totals Summary Table */}
        <table className="w-full border-collapse table-fixed text-[10px] border-2 border-slate-900 mb-4" style={{ marginBottom: '8px' }}>
          <thead>
            <tr className="bg-slate-100 border-y-2 border-slate-900">
              <th className="py-2 px-3 text-left border-r w-[70%]">ページ</th>
              <th className="py-2 px-3 text-right w-[30%]">金額 (税抜)</th>
            </tr>
          </thead>
          <tbody>
            {pageTotals.map((pt, idx) => (
              <tr key={idx} className="border-b border-slate-200" style={{ height: '9mm' }}>
                <td className="px-3 border-r font-bold">P{pt.page} - 内訳</td>
                <td className="px-3 text-right font-mono font-bold">¥{pt.total.toLocaleString()}</td>
              </tr>
            ))}
            {Array.from({ length: Math.max(0, 14 - pageTotals.length) }).map((_, i) => (
              <tr key={`empty-${i}`} className="border-b border-slate-200" style={{ height: '9mm' }}>
                <td className="border-r"></td>
                <td></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-slate-50 font-bold border-t-2 border-slate-900">
              <td className="py-2 px-3 text-right border-r text-[10px] uppercase">小計 (税抜)</td>
              <td className="py-2 px-3 text-right font-mono text-base">¥{displayTotal.toLocaleString()}</td>
            </tr>
            <tr className="bg-slate-50 font-bold border-t border-slate-200">
              <td className="py-2 px-3 text-right border-r text-[10px] uppercase">消費税 (10%)</td>
              <td className="py-2 px-3 text-right font-mono text-base">¥{displayTax.toLocaleString()}</td>
            </tr>
            <tr className="bg-slate-900 text-white font-black border-t-2 border-slate-900">
              <td className="py-2.5 px-3 text-right border-r border-slate-700 text-xs uppercase tracking-wider">御見積合計金額 (税込)</td>
              <td className="py-2.5 px-3 text-right font-mono text-lg">¥{displayGrandTotal.toLocaleString()}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="text-[8px] text-slate-400 flex justify-between font-mono italic mt-4 shrink-0">
        <span>ESTIMATE - COVER PAGE / TAX NOT INCLUDED IN ITEM PRICE</span>
        <span>DAIEI KANKI Co., Ltd.</span>
      </div>
    </div>
  );
};

// Detail Page Component (Page 2+) - Item table only
const EstimateItemRow = React.memo(({
  item,
  idx,
  isEditing,
  onUpdateItem,
  onDeleteItem,
  onSelectSuggestion,
  suggestions,
  suggestionIdx,
  suggestionType,
  setSuggestionIdx,
  setSuggestionType,
  setQuery
}: {
  item: SlipItem | undefined,
  idx: number,
  isEditing: boolean,
  onUpdateItem: (idx: number, data: Partial<SlipItem>) => void,
  onDeleteItem: (idx: number) => void,
  onSelectSuggestion: (idx: number, item: MaterialItem) => void,
  suggestions: MaterialItem[],
  suggestionIdx: number | null,
  suggestionType: 'name' | 'model' | null,
  setSuggestionIdx: (idx: number | null) => void,
  setSuggestionType: (type: 'name' | 'model' | null) => void,
  setQuery: (q: string) => void
}) => {
  const amount = item ? Math.round((item.appliedPrice || 0) * (item.quantity || 0)) : 0;

  if (!item && !isEditing) {
    return (
      <tr key={`empty-${idx}`} className="border-b h-[10.5mm] print:h-[9mm] border-slate-200">
        <td className="border-r"></td><td className="border-r"></td><td className="border-r"></td><td className="border-r"></td><td className="border-r"></td><td className="border-r"></td><td className="border-r"></td><td></td>
        {isEditing && <td className="no-print"></td>}
      </tr>
    );
  }

  return (
    <Draggable draggableId={item?.id || `new-${idx}`} index={idx} isDragDisabled={!isEditing}>
      {(provided, snapshot) => (
        <tr
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          className={`border-b h-[10.5mm] print:h-[9mm] border-slate-200 group transition-colors ${snapshot.isDragging ? 'bg-blue-100 shadow-xl ring-2 ring-blue-400 z-50 rounded-lg' : 'hover:bg-slate-50'}`}
          style={provided.draggableProps.style}
        >
          <td className="text-center border-r text-[9px] font-mono relative">
            {isEditing ? (
              <div className="absolute inset-0 flex items-center justify-center cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 no-print">
                <GripVertical size={12} />
              </div>
            ) : (
              idx + 1
            )}
            <span className="print:inline hidden">{idx + 1}</span>
          </td>
          <td className="px-2 border-r relative">
            {isEditing ? (
              <div className="flex flex-col gap-0.5 relative">
                <div className="flex items-center gap-1">
                  <select
                    value={item?.itemKind || '材料'}
                    onChange={e => onUpdateItem(idx, { itemKind: e.target.value as any })}
                    className="text-[8px] border rounded bg-slate-50 font-bold text-slate-700 py-0.5 px-1 outline-none shrink-0"
                  >
                    <option value="材料">材料</option>
                    <option value="工事費">工事費</option>
                    <option value="外注費">外注費</option>
                    <option value="その他">その他</option>
                  </select>
                  <input
                    type="text"
                    value={item?.name || ''}
                    onChange={e => { onUpdateItem(idx, { name: e.target.value }); setQuery(e.target.value); }}
                    onFocus={e => { setSuggestionIdx(idx); setSuggestionType('name'); setQuery(e.target.value); }}
                    className="w-full text-[10px] px-1 py-0.5 border rounded focus:ring-1 focus:ring-blue-300 outline-none font-bold"
                    placeholder="品名"
                  />
                </div>
                {item?.manufacturer && <span className="text-[8px] text-slate-500 truncate">{item.manufacturer}</span>}
                {suggestionIdx === idx && suggestionType === 'name' && suggestions.length > 0 && (
                  <div className="absolute top-full left-0 z-50 bg-white border-2 border-blue-300 rounded-lg shadow-2xl w-96 max-h-64 overflow-auto">
                    {suggestions.map((s, i) => (
                      <div key={i} onClick={() => onSelectSuggestion(idx, s)} className="px-3 py-2 hover:bg-blue-50 cursor-pointer border-b last:border-b-0">
                        <div className="font-bold text-[11px]">{s.name}</div>
                        <div className="text-[9px] text-slate-500">{s.manufacturer} / {s.model}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col">
                <div className="flex items-center gap-1">
                  {item?.itemKind && (
                    <span className="text-[7px] bg-slate-100 text-slate-600 font-bold px-1 rounded border border-slate-200 print:hidden">
                      {item.itemKind}
                    </span>
                  )}
                  <span className="font-bold truncate text-[10px]">{item?.name}</span>
                </div>
                {item?.manufacturer && <span className="text-[8px] text-slate-500 truncate">{item.manufacturer}</span>}
              </div>
            )}
          </td>
          <td className="px-2 border-r relative font-medium">
            {isEditing ? (
              <div className="relative">
                <input
                  type="text"
                  value={`${item?.model || ''} ${item?.dimensions || ''}`.trim()}
                  onChange={e => { const [model, ...dims] = e.target.value.split(' '); onUpdateItem(idx, { model, dimensions: dims.join(' ') }); setQuery(e.target.value); }}
                  onFocus={e => { setSuggestionIdx(idx); setSuggestionType('model'); setQuery(e.target.value); }}
                  className="w-full text-[10px] px-1 py-0.5 border rounded"
                  placeholder="型式 寸法"
                />
                {suggestionIdx === idx && suggestionType === 'model' && suggestions.length > 0 && (
                  <div className="absolute top-full left-0 z-50 bg-white border-2 border-blue-300 rounded-lg shadow-2xl w-96 max-h-64 overflow-auto mt-1">
                    {suggestions.map(s => (
                      <div key={s.id} onClick={() => onSelectSuggestion(idx, s)} className="px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-slate-100 last:border-0">
                        <div className="font-bold text-xs text-slate-800">{s.name}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{s.manufacturer} | {s.model} {s.dimensions}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <span className="truncate text-[10px]">{item?.model} {item?.dimensions}</span>
            )}
          </td>
          <td className="px-2 text-right border-r">
            {isEditing ? (
              <input type="number" value={item?.quantity || ''} onChange={e => onUpdateItem(idx, { quantity: parseFloat(e.target.value) || 0 })} className="w-full text-right px-1 py-0.5 border rounded font-mono" />
            ) : (
              <span className="font-mono">{item && item.quantity > 0 ? item.quantity.toLocaleString() : ''}</span>
            )}
          </td>
          <td className="px-1 text-center border-r">
            {isEditing ? (
              <input type="text" value={item?.unit || '個'} onChange={e => onUpdateItem(idx, { unit: e.target.value })} className="w-full text-center px-1 py-0.5 border rounded font-medium" />
            ) : (
              <span className="font-medium">{item?.unit}</span>
            )}
          </td>
          <td className="px-2 text-right border-r">
            {isEditing ? (
              <div className="flex flex-col gap-0.5">
                <input type="number" value={item?.listPrice || ''} onChange={e => onUpdateItem(idx, { listPrice: parseFloat(e.target.value) || 0 })} className="w-full text-right px-1 py-0.5 border rounded font-mono text-slate-400" placeholder="定価" />
                <div className="flex items-center justify-end text-[7px] text-slate-400 gap-0.5 no-print">
                  <span>原価:</span>
                  <input type="number" value={item?.costPrice || ''} onChange={e => onUpdateItem(idx, { costPrice: parseFloat(e.target.value) || 0 })} className="w-12 text-right px-0.5 py-0 border rounded font-mono text-slate-600 bg-amber-50/50" placeholder="0" />
                </div>
              </div>
            ) : (
              <span className="font-mono text-slate-400">{item && item.listPrice > 0 ? `¥${item.listPrice.toLocaleString()}` : ''}</span>
            )}
          </td>
          <td className="px-2 text-right border-r">
            {isEditing ? (
              <input type="number" value={item?.appliedPrice || ''} onChange={e => onUpdateItem(idx, { appliedPrice: parseFloat(e.target.value) || 0 })} className="w-full text-right px-1 py-0.5 border rounded font-mono font-bold" placeholder="0" />
            ) : (
              <span className="font-mono font-bold">{item && item.appliedPrice > 0 ? `¥${item.appliedPrice.toLocaleString()}` : ''}</span>
            )}
          </td>
          <td className="px-2 text-right font-mono font-bold relative">
            {amount > 0 ? `¥${amount.toLocaleString()}` : ''}
            {isEditing && item?.name && (
              <button onClick={() => onDeleteItem(idx)} className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity text-rose-500 hover:bg-rose-50 rounded p-1">
                <X size={12} />
              </button>
            )}
          </td>
          {isEditing && (
            <td className="no-print border-l"></td>
          )}
        </tr>
      )}
    </Draggable>
  );
});

const emptySuggestions: MaterialItem[] = [];

// -----------------------------------------------------------------------
// EstimateItemRow - used in both edit panel and print view
// -----------------------------------------------------------------------
const EstimateEditRow = React.memo(({
  item,
  globalIdx,
  isPageStart,
  onUpdateItem,
  onDeleteItem,
  onSelectSuggestion,
  suggestions,
  suggestionIdx,
  suggestionType,
  setSuggestionIdx,
  setSuggestionType,
  setQuery
}: {
  item: SlipItem | undefined,
  globalIdx: number,
  isPageStart?: boolean,
  onUpdateItem: (idx: number, data: Partial<SlipItem>) => void,
  onDeleteItem: (idx: number) => void,
  onSelectSuggestion: (idx: number, item: MaterialItem) => void,
  suggestions: MaterialItem[],
  suggestionIdx: number | null,
  suggestionType: 'name' | 'model' | null,
  setSuggestionIdx: (idx: number | null) => void,
  setSuggestionType: (type: 'name' | 'model' | null) => void,
  setQuery: (q: string) => void
}) => {
  const draggableId = `item-${globalIdx}`;
  return (
    <Draggable draggableId={draggableId} index={globalIdx}>
      {(provided, snapshot) => (
        <tr
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          className={`border-b border-slate-200 group transition-colors cursor-grab active:cursor-grabbing ${snapshot.isDragging
              ? 'bg-blue-100 shadow-2xl ring-2 ring-blue-500 rounded-lg opacity-90'
              : 'hover:bg-amber-50'
            }${isPageStart ? ' border-t-4 border-t-amber-400' : ''}`}
          style={{ ...provided.draggableProps.style, display: 'table-row' }}
        >
          <td className="text-center border-r text-[9px] font-mono text-slate-400 w-12 py-1 px-1">
            <div className="flex items-center justify-center gap-1">
              <GripVertical size={10} className="text-slate-300" />
              <span>{globalIdx + 1}</span>
            </div>
          </td>
          <td className="px-2 border-r relative">
            <div className="flex flex-col gap-0.5 relative">
              <input
                type="text"
                value={item?.name || ''}
                onChange={e => { onUpdateItem(globalIdx, { name: e.target.value }); setQuery(e.target.value); }}
                onFocus={e => { setSuggestionIdx(globalIdx); setSuggestionType('name'); setQuery(e.target.value); }}
                className="w-full text-[10px] px-1 py-0.5 border rounded focus:ring-1 focus:ring-blue-300 outline-none font-bold"
                placeholder="品名"
              />
              {item?.manufacturer && <span className="text-[8px] text-slate-500 truncate">{item.manufacturer}</span>}
              {suggestionIdx === globalIdx && suggestionType === 'name' && suggestions.length > 0 && (
                <div className="absolute top-full left-0 z-50 bg-white border-2 border-blue-300 rounded-lg shadow-2xl w-96 max-h-64 overflow-auto">
                  {suggestions.map((s, i) => (
                    <div key={i} onMouseDown={e => { e.preventDefault(); onSelectSuggestion(globalIdx, s); }} className="px-3 py-2 hover:bg-blue-50 cursor-pointer border-b last:border-b-0">
                      <div className="font-bold text-[11px]">{s.name}</div>
                      <div className="text-[9px] text-slate-500">{s.manufacturer} / {s.model}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </td>
          <td className="px-2 border-r relative">
            <div className="relative">
              <input
                type="text"
                value={`${item?.model || ''} ${item?.dimensions || ''}`.trim()}
                onChange={e => { const [model, ...dims] = e.target.value.split(' '); onUpdateItem(globalIdx, { model, dimensions: dims.join(' ') }); setQuery(e.target.value); }}
                onFocus={e => { setSuggestionIdx(globalIdx); setSuggestionType('model'); setQuery(e.target.value); }}
                className="w-full text-[10px] px-1 py-0.5 border rounded"
                placeholder="型式 寸法"
              />
              {suggestionIdx === globalIdx && suggestionType === 'model' && suggestions.length > 0 && (
                <div className="absolute top-full left-0 z-50 bg-white border-2 border-blue-300 rounded-lg shadow-2xl w-96 max-h-64 overflow-auto mt-1">
                  {suggestions.map(s => (
                    <div key={s.id} onMouseDown={e => { e.preventDefault(); onSelectSuggestion(globalIdx, s); }} className="px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-slate-100 last:border-0">
                      <div className="font-bold text-[11px]">{s.name}</div>
                      <div className="text-[9px] text-slate-500">{s.manufacturer} / {s.model} {s.dimensions}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </td>
          <td className="text-right border-r">
            <input
              type="number"
              value={item?.quantity === 0 ? '' : (item?.quantity ?? '')}
              onChange={e => {
                const raw = e.target.value;
                const val = raw === '' ? 0 : parseFloat(raw);
                const nextQty = Number.isFinite(val) ? val : 0;
                onUpdateItem(globalIdx, { quantity: nextQty, ...(nextQty >= 0 ? { _negQtyConfirmed: false } : {}) } as any);
              }}
              onBlur={() => {
                const q = safeNumber(item?.quantity);
                if (q < 0 && !isAdjustmentRow(item) && !(item as any)?._negQtyConfirmed) {
                  const ok = window.confirm(
                    `⚠️ 通常の資材行（${item?.name || `${globalIdx + 1}行目`}）にマイナスの数量（${q}）が入力されています。\n` +
                    `打ち間違いではありませんか？\n\n` +
                    `・このままマイナス数量を残す場合は「OK」\n・打ち間違いで 0 に戻す場合は「キャンセル」を押してください。`
                  );
                  if (ok) {
                    onUpdateItem(globalIdx, { _negQtyConfirmed: true } as any);
                  } else {
                    onUpdateItem(globalIdx, { quantity: 0, _negQtyConfirmed: false } as any);
                  }
                }
              }}
              className={`w-full text-[10px] px-1 py-0.5 border rounded text-right ${safeNumber(item?.quantity) < 0 && !isAdjustmentRow(item) ? 'border-rose-500 bg-rose-50 text-rose-700 font-bold' : ''}`}
              placeholder="0"
            />
          </td>
          <td className="text-center border-r">
            <input type="text" value={item?.unit || '個'} onChange={e => onUpdateItem(globalIdx, { unit: e.target.value })}
              className="w-full text-[10px] px-1 py-0.5 border rounded text-center" />
          </td>
          <td className="text-right border-r">
            <input
              type="number"
              min="0"
              value={item?.listPrice ?? ''}
              onChange={e => {
                const raw = e.target.value;
                const val = raw === '' ? 0 : parseFloat(raw);
                onUpdateItem(globalIdx, { listPrice: Number.isFinite(val) && val >= 0 ? val : 0 });
              }}
              className="w-full text-[10px] px-1 py-0.5 border rounded text-right text-slate-400"
              placeholder="0"
            />
          </td>
          <td className="text-right border-r">
            <input
              type="number"
              value={item?.appliedPrice ?? ''}
              onChange={e => {
                const raw = e.target.value;
                const val = raw === '' ? 0 : parseFloat(raw);
                const nextPrice = Number.isFinite(val) ? val : 0;
                onUpdateItem(globalIdx, { appliedPrice: nextPrice, ...(nextPrice >= 0 ? { _negPriceConfirmed: false } : {}) } as any);
              }}
              onBlur={() => {
                const p = safeNumber(item?.appliedPrice);
                if (p < 0 && !isAdjustmentRow(item) && !(item as any)?._negPriceConfirmed) {
                  const ok = window.confirm(
                    `⚠️ 通常の資材行（${item?.name || `${globalIdx + 1}行目`}）にマイナスの売価（¥${p.toLocaleString()}）が入力されています。\n` +
                    `打ち間違いではありませんか？（値引き・破損代などの調整品目のみマイナスを想定しています）\n\n` +
                    `・このままマイナス売価を残す場合は「OK」\n・打ち間違いで 0 に戻す場合は「キャンセル」を押してください。`
                  );
                  if (ok) {
                    onUpdateItem(globalIdx, { _negPriceConfirmed: true } as any);
                  } else {
                    onUpdateItem(globalIdx, { appliedPrice: 0, _negPriceConfirmed: false } as any);
                  }
                }
              }}
              className={`w-full text-[10px] px-1 py-0.5 border rounded text-right font-bold ${safeNumber(item?.appliedPrice) < 0 ? (isAdjustmentRow(item) ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-rose-500 bg-rose-50 text-rose-700') : 'text-emerald-700'}`}
              placeholder="0"
            />
          </td>
          <td className={`text-right border-r text-[10px] font-mono ${item && Math.round(safeNumber(item.appliedPrice) * safeNumber(item.quantity)) < 0 ? 'text-rose-600 font-bold' : ''}`}>
            {item ? Math.round(safeNumber(item.appliedPrice) * safeNumber(item.quantity)).toLocaleString() : ''}
          </td>
          <td className="text-center w-8">
            <button onMouseDown={e => { e.preventDefault(); onDeleteItem(globalIdx); }}
              className="p-0.5 text-rose-300 hover:text-rose-500 rounded transition-colors">
              <X size={12} />
            </button>
          </td>
        </tr>
      )}
    </Draggable>
  );
});

// -----------------------------------------------------------------------
// EstimateEditPanel - Single flat Droppable for ~all~ items in edit mode
// -----------------------------------------------------------------------
const EstimateEditPanel = React.memo(({
  estimate,
  onUpdateItem,
  onAddPage,
  masterItems
}: {
  estimate: Estimate,
  onUpdateItem: (idx: number, data: Partial<SlipItem>) => void,
  onAddPage: () => void,
  masterItems: MaterialItem[],
}) => {
  const [suggestionIdx, setSuggestionIdx] = useState<number | null>(null);
  const [suggestionType, setSuggestionType] = useState<'name' | 'model' | null>(null);
  const [query, setQuery] = useState('');

  const suggestions = useMemo(() => {
    if (!query.trim() || suggestionIdx === null) return [];
    return filterAndSortItems(masterItems, query).slice(0, 100);
  }, [query, masterItems, suggestionIdx]);

  const handleSelect = useCallback((idx: number, item: MaterialItem) => {
    onUpdateItem(idx, {
      id: `${item.id}__${generateId()}`,
      originalMaterialId: item.id,
      name: item.name, manufacturer: item.manufacturer,
      model: item.model, dimensions: item.dimensions, unit: item.unit || '個',
      listPrice: item.listPrice || 0, costPrice: item.costPrice || 0,
      sellingPrice: item.sellingPrice || 0, appliedPrice: item.sellingPrice || 0,
      category: item.category
    } as any);
    setSuggestionIdx(null);
    setSuggestionType(null);
    setQuery('');
  }, [onUpdateItem]);

  const handleDelete = useCallback((idx: number) => {
    onUpdateItem(idx, { name: '', quantity: 0, appliedPrice: 0, listPrice: 0, model: '', dimensions: '', manufacturer: '' });
  }, [onUpdateItem]);

  const items = estimate.items || [];
  const numPages = Math.max(1, Math.ceil(items.length / 16));

  return (
    <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden" style={{ width: '210mm' }}>
      <div className="bg-slate-800 text-white px-4 py-2 flex justify-between items-center">
        <span className="text-xs font-black tracking-widest uppercase">内訳 編集モード — 行を掴んでドラッグで並び替え</span>
        <span className="text-[10px] text-slate-400">{items.filter(i => i.name).length} / {items.length} 行</span>
      </div>
      <Droppable droppableId="all-items" direction="vertical">
        {(provided, snapshot) => (
          <table
            className="w-full border-collapse table-fixed text-[10px]"
            style={{ background: snapshot.isDraggingOver ? '#f0f9ff' : 'white' }}
          >
            <thead className="sticky top-0 z-10 bg-slate-100 border-b-2 border-slate-900">
              <tr>
                <th className="py-2 px-1 w-12 border-r text-center text-slate-500">No</th>
                <th className="py-2 px-2 text-left border-r w-[26%]">品名 / メーカー</th>
                <th className="py-2 px-2 text-left border-r w-[20%]">型式 / 寸法</th>
                <th className="py-2 px-2 text-right border-r w-[8%]">数量</th>
                <th className="py-2 px-1 text-center border-r w-[5%]">単位</th>
                <th className="py-2 px-2 text-right border-r w-[10%] text-slate-400">定価</th>
                <th className="py-2 px-2 text-right border-r w-[10%]">売価</th>
                <th className="py-2 px-2 text-right border-r w-[11%]">金額</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody {...provided.droppableProps} ref={provided.innerRef}>
              {items.map((item, idx) => {
                const isPageStart = idx > 0 && idx % 16 === 0;
                return (
                  <EstimateEditRow
                    key={`item-${idx}`}
                    item={item}
                    globalIdx={idx}
                    isPageStart={isPageStart}
                    onUpdateItem={onUpdateItem}
                    onDeleteItem={handleDelete}
                    onSelectSuggestion={handleSelect}
                    suggestions={suggestionIdx === idx ? suggestions : emptySuggestions}
                    suggestionIdx={suggestionIdx}
                    suggestionType={suggestionType}
                    setSuggestionIdx={setSuggestionIdx}
                    setSuggestionType={setSuggestionType}
                    setQuery={setQuery}
                  />
                );
              })}
              {provided.placeholder}
            </tbody>
          </table>
        )}
      </Droppable>
      <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-center">
        <button onClick={onAddPage}
          className="bg-amber-500 text-white px-6 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow hover:bg-amber-600 transition-all active:scale-95">
          <Plus size={16} /> ページを追加 (16行)
        </button>
      </div>
    </div>
  );
});

// -----------------------------------------------------------------------
// EstimateDetailPage - print/view only, no DnD
// -----------------------------------------------------------------------
const EstimateDetailPage = React.memo(({ estimate, pageNumber, settings }: {
  estimate: Estimate,
  pageNumber: number,
  settings: AppSettings | null,
}) => {
  const pageItems = (estimate.items || []).slice((pageNumber - 1) * 16, pageNumber * 16);
  const paddedItems = [...Array(16)].map((_, i) => pageItems[i]);

  return (
    <div className="bg-white p-10 print:p-[15mm] text-slate-900 flex flex-col justify-between h-full w-full box-border min-h-[280mm]">
      <div className="w-full">
        <div className="flex justify-between items-center border-b-2 border-slate-300 pb-1 mb-3 print:mb-2">
          <h2 className="text-lg font-bold">内訳 (Page {pageNumber})</h2>
          <div className="text-xs text-slate-500">{estimate.customerName} 様 - {estimate.constructionName || '一般'}</div>
        </div>
        <table className="w-full border-collapse table-fixed text-[10px] border-2 border-slate-900" style={{ marginBottom: '8px' }}>
          <thead>
            <tr className="bg-slate-100 border-y-2 border-slate-900">
              <th className="py-2 px-1 w-[4%] border-r text-center">No</th>
              <th className="py-2 px-2 text-left border-r w-[26%]">品名 / メーカー</th>
              <th className="py-2 px-2 text-left border-r w-[22%]">型式 / 寸法</th>
              <th className="py-2 px-2 text-right border-r w-[8%]">数量</th>
              <th className="py-2 px-1 text-center border-r w-[6%]">単位</th>
              <th className="py-2 px-2 text-right border-r w-[11%] text-slate-400">定価(抜)</th>
              <th className="py-2 px-2 text-right border-r w-[11%]">売価(抜)</th>
              <th className="py-2 px-2 text-right w-[12%]">金額</th>
            </tr>
          </thead>
          <tbody>
            {paddedItems.map((item, idx) => (
              <tr key={item?.id || `view-${pageNumber}-${idx}`} className="border-b h-[10.5mm] print:h-[9mm] border-slate-200">
                <td className="text-center border-r text-[9px] font-mono">{idx + 1}</td>
                <td className="px-2 border-r">
                  <div className="flex flex-col">
                    <span className="font-bold truncate text-[10px]">{item?.name}</span>
                    {item?.manufacturer && <span className="text-[8px] text-slate-500 truncate">{item.manufacturer}</span>}
                  </div>
                </td>
                <td className="px-2 border-r text-[10px] font-medium">{item ? `${item.model || ''} ${item.dimensions || ''}`.trim() : ''}</td>
                <td className="text-right px-2 border-r text-[10px]">{item?.quantity || ''}</td>
                <td className="text-center border-r text-[10px]">{item?.unit || ''}</td>
                <td className="text-right px-2 border-r text-[10px] text-slate-400 font-mono">{item?.listPrice ? item.listPrice.toLocaleString() : ''}</td>
                <td className="text-right px-2 border-r text-[10px] font-mono font-bold">{item?.appliedPrice ? item.appliedPrice.toLocaleString() : ''}</td>
                <td className="text-right px-2 text-[10px] font-mono">{item ? Math.round((item.appliedPrice || 0) * (item.quantity || 0)).toLocaleString() : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[8px] text-slate-400 flex justify-between font-mono italic mt-4 shrink-0">
        <span>ESTIMATE - DETAIL PAGE / TAX NOT INCLUDED IN ITEM PRICE</span>
        <span>DAIEI KANKI Co., Ltd.</span>
      </div>
    </div>
  );
});


export const EstimateManager: React.FC<EstimateManagerProps> = ({ onClose, onConvertToSlip, masterItems, settings, customers, currentCartCount = 0 }) => {
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [selectedEstimate, setSelectedEstimate] = useState<Estimate | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCustomCustomerMode, setIsCustomCustomerMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EstimateStatus>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isAIScanning, setIsAIScanning] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);
  const aiInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => {
      if (!containerRef.current) return;
      const availableWidth = containerRef.current.clientWidth - 64;
      const a4Width = 794; // 210mm @ 96dpi
      const scale = Math.min(availableWidth / a4Width, 1.0);
      setPreviewScale(scale > 0 ? scale : 1);
    };

    const observer = new ResizeObserver(handleResize);
    if (containerRef.current) observer.observe(containerRef.current);

    window.addEventListener('resize', handleResize);
    handleResize();

    return () => {
      window.removeEventListener('resize', handleResize);
      observer.disconnect();
    };
  }, [selectedEstimate]);

  useEffect(() => {
    const unsub = storage.subscribeToEstimates(setEstimates);
    setIsLoading(false);
    return unsub;
  }, []);

  const filteredEstimates = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return estimates.filter(e => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      return e.customerName.toLowerCase().includes(q) || (e.constructionName || '').toLowerCase().includes(q);
    });
  }, [estimates, searchQuery, statusFilter]);

  const recalculate = useCallback((items: SlipItem[], meta: Partial<Estimate>) => {
    const total = items.reduce((s, i) => s + Math.round((i.appliedPrice || 0) * (i.quantity || 0)), 0);
    const tax = Math.round(total * 0.1);
    const grand = total + tax;
    setSelectedEstimate(prev => prev ? { ...prev, ...meta, items, totalAmount: total, taxAmount: tax, grandTotal: grand } : null);
  }, []);

  const createEmptyItem = useCallback((idx: number): SlipItem => ({
    id: generateId(),
    name: '',
    category: '消耗品・雑材',
    model: '',
    dimensions: '',
    quantity: 0,
    unit: '個',
    appliedPrice: 0,
    costPrice: 0,
    listPrice: 0,
    sellingPrice: 0,
    location: '手入力',
    updatedAt: Date.now()
  }), []);

  const padItems = useCallback((items: SlipItem[]): SlipItem[] => {
    const list = [...(items || [])];
    const targetLength = Math.max(16, Math.ceil(list.length / 16) * 16);
    while (list.length < targetLength) {
      list.push(createEmptyItem(list.length));
    }
    return list;
  }, [createEmptyItem]);

  const handleUpdateMeta = useCallback((data: Partial<Estimate>) => {
    if (!selectedEstimate) return;
    recalculate(selectedEstimate.items, data);
  }, [selectedEstimate, recalculate]);

  const handleManualAdd = useCallback(() => {
    const newItem: SlipItem = {
      id: generateId(),
      name: '',
      category: '消耗品・雑材',
      model: '',
      dimensions: '',
      quantity: 0,
      unit: '個',
      appliedPrice: 0,
      costPrice: 0,
      listPrice: 0,
      sellingPrice: 0,
      location: '手入力',
      updatedAt: Date.now()
    };
    if (selectedEstimate) {
      const newItems = [...selectedEstimate.items.filter(i => i.name.trim() !== ''), newItem];
      recalculate(padItems(newItems), {});
    }
  }, [selectedEstimate, recalculate, padItems]);

  const isNewDraft = Boolean(selectedEstimate && !selectedEstimate.id);

  const sortedCustomers = useMemo(
    () => [...customers].sort((a, b) => a.name.localeCompare(b.name, 'ja')),
    [customers]
  );

  const findCustomerForEstimate = useCallback((est: Estimate | null): Customer | undefined => {
    if (!est) return undefined;
    if (est.customerId) {
      const byId = customers.find(c => c.id === est.customerId);
      if (byId) return byId;
    }
    const name = (est.customerName || '').trim();
    if (!name) return undefined;
    const byExact = customers.find(c => c.name === name);
    if (byExact) return byExact;
    const norm = normalizeForSearch(name);
    return customers.find(c => normalizeForSearch(c.name) === norm);
  }, [customers]);

  const linkedCustomer = useMemo(
    () => (isCustomCustomerMode ? undefined : findCustomerForEstimate(selectedEstimate)),
    [isCustomCustomerMode, findCustomerForEstimate, selectedEstimate]
  );

  const normalizeItemsForCompare = (items: SlipItem[] = []) =>
    items
      .filter(i => Boolean(i.name?.trim() || i.model?.trim() || i.dimensions?.trim() || safeNumber(i.quantity) !== 0 || safeNumber(i.appliedPrice) !== 0))
      .map(i => ({
        name: i.name || '',
        model: i.model || '',
        dimensions: i.dimensions || '',
        quantity: safeNumber(i.quantity),
        unit: i.unit || '個',
        listPrice: safeNumber(i.listPrice),
        appliedPrice: safeNumber(i.appliedPrice),
      }));

  const hasDraftContent = (est: Estimate | null): boolean => {
    if (!est) return false;
    const hasCustomer = Boolean((est.customerName || '').trim() && est.customerName !== '新規顧客');
    const hasSite = Boolean((est.constructionName || '').trim());
    const hasItems = normalizeItemsForCompare(est.items).length > 0;
    return hasCustomer || hasSite || hasItems;
  };

  const hasUnsavedChanges = (): boolean => {
    if (!selectedEstimate || !isEditing) return false;
    if (isNewDraft) return hasDraftContent(selectedEstimate);
    const saved = estimates.find(e => e.id === selectedEstimate.id);
    if (!saved) return true;
    return (
      (saved.customerName || '') !== (selectedEstimate.customerName || '') ||
      (saved.customerId || '') !== (selectedEstimate.customerId || '') ||
      (saved.constructionName || '') !== (selectedEstimate.constructionName || '') ||
      (saved.date || '') !== (selectedEstimate.date || '') ||
      (saved.validUntil || '') !== (selectedEstimate.validUntil || '') ||
      (saved.receivingPerson || '') !== (selectedEstimate.receivingPerson || '') ||
      JSON.stringify(normalizeItemsForCompare(saved.items)) !== JSON.stringify(normalizeItemsForCompare(selectedEstimate.items))
    );
  };

  const handleNewEstimate = () => {
    if (isNewDraft) {
      if (!hasDraftContent(selectedEstimate)) return;
      if (!window.confirm('作成中の未保存の見積を破棄して、新しく作り直しますか？')) return;
    } else if (isEditing && hasUnsavedChanges()) {
      if (!window.confirm('編集中の内容は保存されていません。破棄して新規見積を作成しますか？')) return;
    }
    const today = new Date();
    const newDraft: Estimate = {
      id: '',
      createdAt: Date.now(),
      date: getTodayJSTString(today),
      validUntil: addDaysJSTString(30, today),
      customerName: '',
      constructionName: '',
      items: padItems([]),
      totalAmount: 0,
      taxAmount: 0,
      grandTotal: 0,
      status: 'pending',
      deliveryTime: 'none',
      deliveryDestination: 'none',
      slipNumber: `EST-${generateId().slice(0, 6).toUpperCase()}`
    };
    setSelectedEstimate(newDraft);
    setIsCustomCustomerMode(false);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (!selectedEstimate) {
      setIsEditing(false);
      return;
    }
    if (isNewDraft) {
      if (hasDraftContent(selectedEstimate) && !window.confirm('未保存の新規見積を破棄しますか？')) return;
      setSelectedEstimate(null);
      setIsEditing(false);
      return;
    }
    if (hasUnsavedChanges() && !window.confirm('編集中の変更を破棄して保存済みの内容に戻しますか？')) {
      return;
    }
    const saved = estimates.find(e => e.id === selectedEstimate.id);
    if (saved) {
      setSelectedEstimate({ ...saved, items: padItems(saved.items) });
    }
    setIsCustomCustomerMode(false);
    setIsEditing(false);
  };

  const handleSelectEstimate = (e: Estimate) => {
    if (selectedEstimate?.id === e.id && !isNewDraft) return;
    if (isEditing && hasUnsavedChanges()) {
      if (!window.confirm('編集中の内容は保存されていません。破棄して別の見積を開きますか？')) return;
    }
    setSelectedEstimate({ ...e, items: padItems(e.items) });
    const matched = findCustomerForEstimate(e);
    setIsCustomCustomerMode(Boolean((e.customerName || '').trim() && !matched));
    setIsEditing(false);
  };

  const handleDeleteEstimate = async () => {
    if (!selectedEstimate || !selectedEstimate.id || isSaving) return;
    if (!window.confirm('この見積データを削除しますか？')) return;
    setIsSaving(true);
    try {
      await storage.deleteEstimate(selectedEstimate.id);
      setSelectedEstimate(null);
      setIsEditing(false);
    } catch (e: any) {
      console.error('Delete Estimate Error:', e);
      alert(`削除に失敗しました: ${e?.message || '不明なエラー'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCloseModal = () => {
    if (isEditing && hasUnsavedChanges()) {
      if (!window.confirm('編集中の内容は保存されていません。破棄して見積管理を閉じますか？')) return;
    }
    onClose();
  };

  const handleUpdateItem = useCallback((idx: number, data: Partial<SlipItem>) => {
    if (!selectedEstimate) return;
    const newItems = [...selectedEstimate.items];
    while (newItems.length <= idx) {
      newItems.push(createEmptyItem(newItems.length));
    }
    newItems[idx] = { ...newItems[idx], ...data };
    if (!newItems[idx].id) newItems[idx].id = generateId(); // Safety net in case id got lost

    recalculate(newItems, {});
  }, [selectedEstimate, recalculate, createEmptyItem]);

  const handleDragEnd = useCallback((result: DropResult) => {
    if (!result.destination || !selectedEstimate) return;
    if (result.source.index === result.destination.index) return;

    const items = Array.from(selectedEstimate.items);
    const [moved] = items.splice(result.source.index, 1);
    items.splice(result.destination.index, 0, moved);
    recalculate(items, {});
  }, [selectedEstimate, recalculate]);
  const handleSave = async () => {
    if (!selectedEstimate || isSaving) return;
    const trimmedCustomer = (selectedEstimate.customerName || '').trim();
    if (!trimmedCustomer) {
      alert('顧客名を入力または選択してください。');
      return;
    }
    const items = selectedEstimate.items || [];
    const unconfirmedNegRows = items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => {
        if (isAdjustmentRow(it)) return false;
        const negQty = safeNumber(it.quantity) < 0 && !(it as any)._negQtyConfirmed;
        const negPrice = safeNumber(it.appliedPrice) < 0 && !(it as any)._negPriceConfirmed;
        return negQty || negPrice;
      });
    if (unconfirmedNegRows.length > 0) {
      const preview = unconfirmedNegRows
        .slice(0, 5)
        .map(({ it, idx }) => `・${idx + 1}行目「${it.name || '品名未入力'}」(数量: ${safeNumber(it.quantity)}, 売価: ¥${safeNumber(it.appliedPrice).toLocaleString()})`)
        .join('\n');
      const okNeg = window.confirm(
        `⚠️ 通常の資材行にマイナスの数量または売価が含まれています（${unconfirmedNegRows.length}件）。\n` +
        `${preview}${unconfirmedNegRows.length > 5 ? '\n…他' : ''}\n\n` +
        `値引き・破損代などの調整品目以外へのマイナス入力は打ち間違いの恐れがあります。\nこのまま保存してよろしいですか？（キャンセルで編集画面に戻ります）`
      );
      if (!okNeg) return;
    }
    const cleanedItems = items.map(it => {
      const { _negQtyConfirmed, _negPriceConfirmed, ...rest } = it as any;
      return {
        ...rest,
        quantity: safeNumber(it.quantity),
        appliedPrice: safeNumber(it.appliedPrice),
        listPrice: Math.max(0, safeNumber(it.listPrice)),
        costPrice: Math.max(0, safeNumber(it.costPrice)),
      } as SlipItem;
    });
    const total = cleanedItems.reduce((s, i) => s + Math.round(i.appliedPrice * i.quantity), 0);
    const tax = Math.round(total * 0.1);
    const grand = total + tax;
    if (grand < 0) {
      const okTotalNeg = window.confirm(
        `⚠️ 御見積合計金額（税込）がマイナス（¥${grand.toLocaleString()}）になっています。\nこのまま保存してよろしいですか？`
      );
      if (!okTotalNeg) return;
    }
    const matchedCustomer = isCustomCustomerMode
      ? undefined
      : (selectedEstimate.customerId
        ? customers.find(c => c.id === selectedEstimate.customerId)
        : customers.find(c => c.name === trimmedCustomer || normalizeForSearch(c.name) === normalizeForSearch(trimmedCustomer)));
    const trimmedSite = (selectedEstimate.constructionName || '').trim();
    const matchedSite = matchedCustomer?.sites?.find(
      s => (selectedEstimate.siteId && s.id === selectedEstimate.siteId) || s.name === trimmedSite
    );

    const payload: Estimate = {
      ...selectedEstimate,
      customerId: matchedCustomer ? matchedCustomer.id : '',
      customerName: matchedCustomer ? matchedCustomer.name : trimmedCustomer,
      siteId: matchedSite ? matchedSite.id : '',
      constructionName: trimmedSite,
      items: cleanedItems,
      totalAmount: total,
      taxAmount: tax,
      grandTotal: grand,
    };
    setIsSaving(true);
    try {
      if (!selectedEstimate.id) {
        const { id: _unused, ...newPayload } = {
          ...payload,
          createdAt: Date.now(),
        };
        const newId = await storage.addEstimate(newPayload);
        setSelectedEstimate({ ...newPayload, id: newId });
      } else {
        await storage.updateEstimate(selectedEstimate.id, payload);
        setSelectedEstimate(payload);
      }
      setIsEditing(false);
    } catch (e: any) {
      console.error("Save Error:", e);
      alert(`保存に失敗しました: ${e.message || '不明なエラー'}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangeStatus = async (nextStatus: EstimateStatus) => {
    if (!selectedEstimate?.id) return;
    if (selectedEstimate.status === 'converted') {
      alert('すでに伝票変換済みの見積ステータスは変更できません。');
      return;
    }
    const label = ESTIMATE_STATUS_META[nextStatus].label;
    if (!window.confirm(`この見積のステータスを「${label}」に変更しますか？`)) return;
    try {
      await storage.updateEstimate(selectedEstimate.id, { status: nextStatus });
      setSelectedEstimate(prev => prev ? { ...prev, status: nextStatus } : null);
    } catch (e: any) {
      alert(`ステータスの更新に失敗しました: ${e?.message || '不明なエラー'}`);
    }
  };

  const handleAdoptAndConvert = async () => {
    if (!selectedEstimate || !onConvertToSlip) return;
    if (selectedEstimate.status === 'converted') {
      alert('この見積はすでに伝票へ変換済みです（二重変換はできません）。');
      return;
    }
    if (selectedEstimate.status === 'rejected') {
      alert('失注の見積はそのまま伝票へ変換できません。必要な場合は「見積中へ戻す」を実行してから変換してください。');
      return;
    }
    const namedItems = (selectedEstimate.items || []).filter(i => (i.name || '').trim() !== '');
    const validItems = namedItems.filter(i => (Number(i.quantity) || 0) > 0);
    const zeroQtyCount = namedItems.length - validItems.length;
    if (validItems.length === 0) {
      alert('伝票へ連携できる明細がありません（品名が入力され、数量が1以上の行が必要です）。');
      return;
    }
    if (isEstimateExpired(selectedEstimate.validUntil)) {
      const okExpired = window.confirm(
        `⚠️ 有効期限切れの見積です（有効期限: ${selectedEstimate.validUntil}）\n\n` +
        `価格改定等で現在の単価と変わっている可能性があります。\n` +
        `有効期限を過ぎたこのままの単価で「採用」して伝票作成カートへ連携してよろしいですか？`
      );
      if (!okExpired) return;
    }
    const zeroQtyNotice = zeroQtyCount > 0
      ? `\n※数量が0以下の明細 ${zeroQtyCount} 件は除外し、${validItems.length} 件のみ伝票へ連携します。`
      : '';
    const cartReplaceWarning = currentCartCount > 0
      ? `\n\n⚠️ 現在、伝票作成カートに ${currentCartCount} 件の明細が入っています。\n変換すると現在のカート内容は上書き（置換）されて消えます。`
      : '';
    if (window.confirm(
      `この見積（${validItems.length} 件）を「伝票変換済」として確定し、伝票作成カートへ連携しますか？\n` +
      `※マスター未登録の資材は自動登録されません（必要に応じて伝票画面で1件ずつ登録できます）。` +
      zeroQtyNotice +
      cartReplaceWarning
    )) {
      await storage.updateEstimate(selectedEstimate.id, { status: 'converted' });
      setSelectedEstimate(prev => prev ? { ...prev, status: 'converted' } : null);
      onConvertToSlip(validItems, selectedEstimate.customerName, selectedEstimate.constructionName);
      onClose();
    }
  };

  const handlePrintEstimate = () => {
    if (!selectedEstimate) return;
    if (isEstimateExpired(selectedEstimate.validUntil)) {
      const okPrint = window.confirm(
        `⚠️ 有効期限切れの見積です（有効期限: ${selectedEstimate.validUntil}）\nこのまま印刷してよろしいですか？`
      );
      if (!okPrint) return;
    }
    window.print();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md z-[150] flex items-center justify-center p-4">
      <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-7xl h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95">
        <div className="p-3 sm:p-6 border-b flex justify-between items-center bg-slate-50/50 no-print">
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="w-8 h-8 sm:w-12 sm:h-12 bg-amber-100 text-amber-600 rounded-xl sm:rounded-2xl flex items-center justify-center shadow-sm font-bold"><FileText size={16} className="sm:hidden" /><FileText size={24} className="hidden sm:block" /></div>
            <div><h2 className="text-base sm:text-2xl font-black text-slate-900 tracking-tight">見積管理</h2><p className="hidden sm:block text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5 font-mono">ESTIMATE MANAGEMENT SYSTEM PRO</p></div>
          </div>
          <div className="flex items-center gap-1 sm:gap-3">
            <button onClick={handleCloseModal} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-xl transition-all"><X size={20} className="sm:hidden" /><X size={28} className="hidden sm:block" /></button>
          </div>
        </div>

        <style dangerouslySetInnerHTML={{
          __html: `
            @media print {
              @page { margin: 0; size: A4; }
              * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
              body { background: white !important; margin: 0 !important; padding: 0 !important; }
              .no-print { display: none !important; }
              .estimate-print-page { 
                transform: none !important; 
                box-shadow: none !important; 
                page-break-after: always;
                width: 210mm !important;
                min-height: 297mm !important;
              }
              #print-target > div,
              .estimate-print-page > div,
              .estimate-print-page > * {
                padding: 15mm !important;
                width: 100% !important;
                box-sizing: border-box !important;
              }
            }
          `
        }} />

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          <div className="w-full md:w-1/3 border-b md:border-b-0 md:border-r bg-slate-50 flex flex-col no-print max-h-[40vh] md:max-h-none">
            <div className="p-2 sm:p-4 border-b bg-white space-y-2 sm:space-y-3">
              <button onClick={handleNewEstimate} className="w-full flex items-center justify-center gap-1.5 sm:gap-2 bg-amber-500 text-white py-2 sm:py-3 rounded-xl sm:rounded-2xl text-[10px] sm:text-xs font-black shadow-lg hover:bg-amber-600 transition-all active:scale-95">
                <Plus size={14} className="sm:hidden" /><Plus size={18} className="hidden sm:block" /> <span className="hidden sm:inline">新規</span>見積作成
              </button>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
                <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="顧客・現場名で検索..." className="w-full pl-10 pr-4 py-1.5 sm:py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-bold outline-none focus:ring-2 focus:ring-amber-500 transition-all" />
              </div>
              <div className="flex flex-wrap gap-1">
                {(['all', 'pending', 'accepted', 'converted', 'rejected'] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-black transition-all ${statusFilter === st ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                  >
                    {st === 'all' ? 'すべて' : ESTIMATE_STATUS_META[st].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 sm:p-4 space-y-2 sm:space-y-3">
              {filteredEstimates.map(e => (
                <div key={e.id} onClick={() => handleSelectEstimate(e)} className={`p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border transition-all cursor-pointer group ${selectedEstimate?.id === e.id ? 'bg-amber-50 border-amber-300 shadow-md' : 'bg-white hover:border-amber-200 hover:shadow-sm'}`}>
                  <div className="flex justify-between items-start mb-1.5 sm:mb-2">
                    <span className="text-[8px] sm:text-[9px] font-black text-slate-400 font-mono">#{e.slipNumber}</span>
                    <div className="flex items-center gap-1">
                      {isEstimateExpired(e.validUntil) && (
                        <span className="text-[8px] sm:text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700">期限切れ</span>
                      )}
                      <span className={`text-[8px] sm:text-[9px] font-black px-1.5 sm:px-2 py-0.5 rounded-full uppercase ${(ESTIMATE_STATUS_META[e.status] || ESTIMATE_STATUS_META.pending).cls}`}>{(ESTIMATE_STATUS_META[e.status] || ESTIMATE_STATUS_META.pending).label}</span>
                    </div>
                  </div>
                  <h4 className="font-black text-slate-900 text-xs sm:text-sm truncate">{e.customerName}</h4>
                  <p className="text-[9px] sm:text-[10px] text-slate-500 font-bold truncate">現場: {e.constructionName || '未指定'}</p>
                  <div className="mt-2 sm:mt-3 flex justify-between items-end gap-2">
                    <span className={`text-[8px] sm:text-[9px] font-bold shrink-0 ${isEstimateExpired(e.validUntil) ? 'text-rose-600' : 'text-slate-400'}`}>
                      {e.date}{e.validUntil ? ` (期限: ${e.validUntil})` : ''}
                    </span>
                    <span className="text-xs sm:text-sm font-black text-amber-600 font-mono truncate">¥{(e.grandTotal || 0).toLocaleString()}</span>
                  </div>
                </div>
              ))}
              {filteredEstimates.length === 0 && <div className="text-center py-20 text-slate-300 text-xs font-bold uppercase tracking-widest">見積データがありません</div>}
            </div>
          </div>

          <div className="flex-1 bg-slate-200/30 overflow-auto flex justify-center items-start relative box-border" ref={containerRef}>
            {selectedEstimate ? (
              isEditing ? (
                // ---- EDIT MODE: single flat DragDropContext + EstimateEditPanel ----
                <DragDropContext onDragEnd={handleDragEnd}>
                  <div className="flex flex-col items-center gap-4 w-full py-6" style={{ minWidth: 'calc(210mm + 64px)' }}>
                    {/* Sticky control bar */}
                    <div className="no-print bg-white p-2 sm:p-4 rounded-xl sm:rounded-2xl shadow-xl sticky top-2 sm:top-4 z-20 border border-slate-200 flex gap-2 justify-between items-center" style={{ width: '210mm' }}>
                      <div className="flex items-center gap-2">
                        <button onClick={handleSave} disabled={isSaving} className="bg-blue-600 text-white px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg active:scale-95 hover:bg-blue-700 disabled:opacity-50"><Save size={16} /> {isSaving ? '保存中...' : '保存'}</button>
                        <button onClick={handleCancelEdit} disabled={isSaving} className="bg-slate-100 px-4 py-2 rounded-xl text-xs font-black hover:bg-slate-200 disabled:opacity-50">キャンセル</button>
                        {isNewDraft && (
                          <span className="text-[10px] font-black text-amber-700 bg-amber-100 px-2.5 py-1 rounded-full">未保存（保存を押すまで一覧に残りません）</span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <button onClick={handleManualAdd} className="bg-slate-800 text-white px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1 hover:bg-slate-700"><Plus size={14} /> 行を追加</button>
                        {selectedEstimate.id && (
                          <button onClick={handleDeleteEstimate} disabled={isSaving} className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl disabled:opacity-50"><Trash2 size={16} /></button>
                        )}
                      </div>
                    </div>
                    {/* Edit panel with cover meta */}
                    <div className="bg-white rounded-2xl shadow-xl border border-slate-200 p-6" style={{ width: '210mm' }}>
                      <div className="grid grid-cols-2 gap-4 mb-4 text-xs">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-slate-500 font-bold">顧客名（台帳から選択）</label>
                            {linkedCustomer ? (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">台帳紐付済</span>
                            ) : (
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">台帳未登録（スポット）</span>
                            )}
                          </div>
                          <select
                            value={isCustomCustomerMode ? '__custom__' : (linkedCustomer?.id || '')}
                            onChange={e => {
                              const val = e.target.value;
                              if (val === '__custom__') {
                                setIsCustomCustomerMode(true);
                                handleUpdateMeta({ customerId: '', siteId: '' });
                                return;
                              }
                              const picked = sortedCustomers.find(c => c.id === val);
                              setIsCustomCustomerMode(false);
                              if (picked) {
                                handleUpdateMeta({ customerId: picked.id, customerName: picked.name, siteId: '' });
                              } else {
                                handleUpdateMeta({ customerId: '', customerName: '', siteId: '' });
                              }
                            }}
                            className="w-full border rounded-lg px-2 py-1.5 font-bold bg-white"
                          >
                            <option value="">-- 顧客台帳から選択 --</option>
                            {sortedCustomers.map(c => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                            <option value="__custom__">＋ 台帳外の顧客を手入力（スポット見積）</option>
                          </select>
                          {isCustomCustomerMode && (
                            <input
                              value={selectedEstimate.customerName}
                              onChange={e => handleUpdateMeta({ customerName: e.target.value, customerId: '', siteId: '' })}
                              placeholder="スポット顧客名を入力..."
                              className="w-full border border-amber-300 bg-amber-50/40 rounded-lg px-2 py-1.5 font-bold mt-1.5"
                            />
                          )}
                        </div>
                        <div>
                          <label className="block text-slate-500 font-bold mb-1">現場名</label>
                          {linkedCustomer && (linkedCustomer.sites || []).filter(s => !s.isClosed).length > 0 && (
                            <select
                              value={linkedCustomer.sites?.find(s => s.id === selectedEstimate.siteId || s.name === selectedEstimate.constructionName)?.id || ''}
                              onChange={e => {
                                const pickedSite = linkedCustomer.sites?.find(s => s.id === e.target.value);
                                if (pickedSite) {
                                  handleUpdateMeta({ siteId: pickedSite.id, constructionName: pickedSite.name });
                                } else {
                                  handleUpdateMeta({ siteId: '' });
                                }
                              }}
                              className="w-full border rounded-lg px-2 py-1 text-[11px] font-bold bg-slate-50 mb-1.5"
                            >
                              <option value="">-- 登録済み現場から選ぶ（任意） --</option>
                              {(linkedCustomer.sites || []).filter(s => !s.isClosed).map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                          )}
                          <input
                            value={selectedEstimate.constructionName || ''}
                            onChange={e => {
                              const nextSiteName = e.target.value;
                              const matchedSite = linkedCustomer?.sites?.find(s => s.name === nextSiteName.trim());
                              handleUpdateMeta({ constructionName: nextSiteName, siteId: matchedSite ? matchedSite.id : '' });
                            }}
                            placeholder="現場名を入力（または上から選択）"
                            className="w-full border rounded-lg px-2 py-1.5 font-bold"
                          />
                        </div>
                        <div><label className="block text-slate-500 font-bold mb-1">見積日</label>
                          <input type="date" value={selectedEstimate.date} onChange={e => handleUpdateMeta({ date: e.target.value })} className="w-full border rounded-lg px-2 py-1.5" /></div>
                        <div><label className="block text-slate-500 font-bold mb-1">有効期限</label>
                          <input type="date" value={selectedEstimate.validUntil} onChange={e => handleUpdateMeta({ validUntil: e.target.value })} className="w-full border rounded-lg px-2 py-1.5" /></div>
                      </div>
                    </div>
                    <EstimateEditPanel
                      estimate={selectedEstimate}
                      onUpdateItem={handleUpdateItem}
                      onAddPage={() => {
                        const currentItems = selectedEstimate.items || [];
                        const newRows = Array.from({ length: 16 }).map((_, i) => createEmptyItem(currentItems.length + i));
                        setSelectedEstimate({ ...selectedEstimate, items: [...currentItems, ...newRows] });
                      }}
                      masterItems={masterItems}
                    />
                  </div>
                </DragDropContext>
              ) : (
                // ---- VIEW MODE: scaled paginated A4 pages ----
                <div className="flex flex-col items-center gap-6 w-full py-8" style={{ minWidth: `calc(210mm * ${previewScale} + 64px)` }}>
                  {/* View mode control bar */}
                  <div className="no-print bg-white p-2 sm:p-4 rounded-xl sm:rounded-2xl shadow-xl sticky top-2 sm:top-4 z-10 border border-slate-200 flex gap-2 flex-wrap justify-between items-center" style={{ width: `calc(210mm * ${previewScale})`, minWidth: '280px' }}>
                    <div className="flex flex-wrap gap-2 items-center">
                      <button
                        onClick={() => {
                          const matched = findCustomerForEstimate(selectedEstimate);
                          setIsCustomCustomerMode(Boolean((selectedEstimate.customerName || '').trim() && !matched));
                          setIsEditing(true);
                        }}
                        className="bg-slate-900 text-white px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 hover:bg-slate-800 shadow-md"
                      >
                        <Edit3 size={16} /> 編集
                      </button>
                      <button
                        onClick={handleAdoptAndConvert}
                        disabled={selectedEstimate.status === 'converted' || selectedEstimate.status === 'rejected'}
                        className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg transition-all ${selectedEstimate.status === 'converted' || selectedEstimate.status === 'rejected' ? 'bg-slate-200 text-slate-500 cursor-not-allowed shadow-none' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
                      >
                        <ShoppingCart size={16} /> {selectedEstimate.status === 'converted' ? '伝票変換済' : '採用・伝票へ'}
                      </button>
                      {selectedEstimate.status !== 'converted' && selectedEstimate.status !== 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleChangeStatus('rejected')}
                          className="px-3 py-2 rounded-xl text-xs font-black bg-slate-100 text-slate-600 border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 flex items-center gap-1"
                        >
                          <XCircle size={14} /> 失注
                        </button>
                      )}
                      {selectedEstimate.status === 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleChangeStatus('pending')}
                          className="px-3 py-2 rounded-xl text-xs font-black bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 flex items-center gap-1"
                        >
                          <RotateCcw size={14} /> 見積中へ戻す
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2 items-center">
                      <div className="flex items-center gap-1 bg-slate-100 px-2 py-1 rounded-xl border border-slate-200">
                        <button onClick={() => setPreviewScale(s => Math.max(0.3, s - 0.1))} className="p-1 hover:bg-slate-200 rounded"><Minus size={14} /></button>
                        <span className="text-xs font-mono font-bold text-slate-600 w-10 text-center">{Math.round(previewScale * 100)}%</span>
                        <button onClick={() => setPreviewScale(s => Math.min(3.0, s + 0.1))} className="p-1 hover:bg-slate-200 rounded"><Plus size={14} /></button>
                      </div>
                      <button onClick={handlePrintEstimate} className="bg-slate-100 text-slate-900 border border-slate-200 px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 hover:bg-slate-200 shadow-sm"><Printer size={16} /> 印刷</button>
                      <button onClick={handleDeleteEstimate} disabled={isSaving} className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl disabled:opacity-50"><Trash2 size={18} /></button>
                    </div>
                    {isEstimateExpired(selectedEstimate.validUntil) && (
                      <div className="w-full px-3 py-2 bg-rose-50 border border-rose-200 rounded-xl text-xs font-black text-rose-700 flex items-center justify-between gap-2">
                        <span>⚠️ 有効期限切れの見積です（期限: {selectedEstimate.validUntil}）— 採用・印刷前に単価をご確認ください</span>
                      </div>
                    )}
                  </div>
                  {/* Cover page */}
                  <div id="print-target" className="estimate-print-page bg-white shadow-2xl print:shadow-none print:m-0 box-border origin-top"
                    style={{ width: '210mm', minHeight: '297mm', transform: `scale(${previewScale})`, pageBreakAfter: 'always' }}>
                    <EstimateCoverPage estimate={selectedEstimate} isEditing={false} onUpdateMeta={handleUpdateMeta}
                      pageTotals={Array.from({ length: Math.max(1, Math.ceil((selectedEstimate.items || []).length / 16)) }).map((_, i) => ({
                        page: i + 1,
                        total: (selectedEstimate.items || []).slice(i * 16, i * 16 + 16).reduce((s, item) => s + Math.round((item.appliedPrice || 0) * (item.quantity || 0)), 0)
                      }))}
                      settings={settings}
                    />
                  </div>
                  {/* Detail pages */}
                  {Array.from({ length: Math.max(1, Math.ceil((selectedEstimate.items || []).length / 16)) }).map((_, i) => (
                    <div key={`detail-${i}`} className="estimate-print-page bg-white shadow-2xl print:shadow-none print:m-0 box-border origin-top"
                      style={{ width: '210mm', minHeight: '297mm', transform: `scale(${previewScale})`, pageBreakAfter: i < Math.max(1, Math.ceil((selectedEstimate.items || []).length / 16)) - 1 ? 'always' : 'auto' }}>
                      <EstimateDetailPage estimate={selectedEstimate} pageNumber={i + 1} settings={settings} />
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-slate-300">
                <FileText size={80} className="opacity-10 mb-4" />
                <p className="text-sm font-black uppercase tracking-widest opacity-30">見積データを選択、または新規作成してください</p>
                <div className="mt-6 p-4 bg-white/50 border border-slate-200 rounded-2xl flex items-center gap-3">
                  <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-xl flex items-center justify-center">
                    <Sparkles size={20} />
                  </div>
                  <p className="text-[10px] text-slate-500 font-bold leading-tight">
                    FAXなどの画像から見積を作成する場合は、<br />
                    右下の<span className="text-indigo-600">AI高橋さん</span>に写真を送ってください。
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          .no-print { display: none !important; }
          
          * { 
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          /* Reset all potential clipping containers */
          .fixed.inset-0, 
          .fixed.inset-0 > div,
          .bg-slate-200\\/30,
          .py-8,
          .overflow-auto {
            position: static !important;
            display: block !important;
            overflow: visible !important;
            height: auto !important;
            max-height: none !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            transform: none !important;
            box-shadow: none !important;
            background: white !important;
          }

          #print-target,
          .estimate-print-page {
            display: block !important;
            width: 210mm !important;
            height: auto !important;
            margin: 0 !important;
            background: white !important;
            box-sizing: border-box !important;
          }

          /* Reinforce borders for print */
          table { border-collapse: collapse !important; width: 100% !important; }
          th, td { border: 1px solid #e2e8f0 !important; }
          .border-slate-900 { border-color: #0f172a !important; }
          .border-slate-200 { border-color: #e2e8f0 !important; }

          body, html {
            height: auto !important;
            overflow: visible !important;
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
          }
        }
      `}</style>
    </div>
  );
};
