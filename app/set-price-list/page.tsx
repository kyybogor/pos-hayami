'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import DashboardLayout from '@/components/DashboardLayout';
import SearchableSelect from '@/components/SearchableSelect';
import {
  Tag,
  Search,
  RefreshCw,
  Edit3,
  Check,
  X,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Filter,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  DollarSign,
} from 'lucide-react';

interface PriceListItem {
  id_bahan: string;
  model: string;
  ukuran: string;
  nama_barang: string;
  harga: number;
  uom: string;
  total_stock: number;
}

export default function SetPriceListPage() {
  const [items, setItems] = useState<PriceListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // 3 Filter options: Tipe (id_bahan), Model, Ukuran
  const [tipeOptions, setTipeOptions] = useState<string[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [ukuranOptions, setUkuranOptions] = useState<string[]>([]);

  // Selected filters
  const [selectedTipe, setSelectedTipe] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const [selectedUkuran, setSelectedUkuran] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);

  // Inline edit state
  const [inlineEditingKey, setInlineEditingKey] = useState<string | null>(null);
  const [inlinePriceValue, setInlinePriceValue] = useState<string>('');

  // Modal edit state
  const [editingItem, setEditingItem] = useState<PriceListItem | null>(null);
  const [modalPriceInput, setModalPriceInput] = useState<string>('');
  const [modalLoading, setModalLoading] = useState(false);

  // Notification Toast
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3500);
  };

  // Helper formatting currency
  const formatRupiah = (val: number | string) => {
    const num = Number(val) || 0;
    return `Rp ${num.toLocaleString('id-ID')}`;
  };

  // Fetch filter options (Tipe, Model, Ukuran) from database
  useEffect(() => {
    async function fetchOptions() {
      try {
        const res = await fetch('/api/set-price-list?options=true');
        const json = await res.json();
        if (res.ok && json.success && json.options) {
          setTipeOptions(json.options.tipe || []);
          setModelOptions(json.options.model || []);
          setUkuranOptions(json.options.ukuran || []);
        }
      } catch (err) {
        console.error('Failed to fetch options for set price list:', err);
      }
    }
    fetchOptions();
  }, []);

  // Fetch price list data
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedTipe) params.append('tipe', selectedTipe);
      if (selectedModel) params.append('model', selectedModel);
      if (selectedUkuran) params.append('ukuran', selectedUkuran);
      if (appliedSearch) params.append('search', appliedSearch);
      params.append('page', String(page));
      params.append('limit', String(limit));

      const res = await fetch(`/api/set-price-list?${params.toString()}`);
      const json = await res.json();

      if (res.ok && json.success && json.data) {
        setItems(json.data.items || []);
        if (json.data.pagination) {
          setTotalPages(json.data.pagination.total_pages || 1);
          setTotalItems(json.data.pagination.total_items || 0);
        }
      } else {
        setItems([]);
        setTotalItems(0);
        setTotalPages(1);
      }
    } catch (err) {
      console.error('Fetch price list error:', err);
      showToast('Gagal memuat data price list', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedTipe, selectedModel, selectedUkuran, appliedSearch, page, limit]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Handle Search Input Debounce or Enter
  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setAppliedSearch(searchQuery.trim());
    setPage(1);
  };

  // Reset all filters
  const handleResetFilters = () => {
    setSelectedTipe('');
    setSelectedModel('');
    setSelectedUkuran('');
    setSearchQuery('');
    setAppliedSearch('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    selectedTipe || selectedModel || selectedUkuran || appliedSearch
  );

  // Update Price API Call
  const handleSavePrice = async (
    item: PriceListItem,
    newPriceVal: number,
    isModal = false
  ) => {
    if (isNaN(newPriceVal) || newPriceVal < 0) {
      showToast('Harga harus berupa angka valid dan minimal 0!', 'error');
      return;
    }

    const itemKey = `${item.id_bahan}___${item.model}___${item.ukuran}`;
    if (isModal) {
      setModalLoading(true);
    } else {
      setUpdatingId(itemKey);
    }

    try {
      const res = await fetch('/api/set-price-list', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_bahan: item.id_bahan,
          model: item.model,
          ukuran: item.ukuran,
          harga: newPriceVal,
        }),
      });

      const json = await res.json();

      if (res.ok && json.success) {
        // Optimistic update local state
        setItems((prev) =>
          prev.map((it) => {
            if (
              it.id_bahan === item.id_bahan &&
              it.model === item.model &&
              it.ukuran === item.ukuran
            ) {
              return { ...it, harga: newPriceVal };
            }
            return it;
          })
        );

        showToast(
          `Harga ${item.nama_barang} berhasil diupdate ke ${formatRupiah(newPriceVal)}!`,
          'success'
        );

        if (isModal) {
          setEditingItem(null);
        } else {
          setInlineEditingKey(null);
        }
      } else {
        showToast(json.message || 'Gagal menyimpan perubahan harga!', 'error');
      }
    } catch (err) {
      console.error('Error saving price:', err);
      showToast('Terjadi kesalahan saat menyimpan harga!', 'error');
    } finally {
      if (isModal) {
        setModalLoading(false);
      } else {
        setUpdatingId(null);
      }
    }
  };

  // Open Modal
  const openEditModal = (item: PriceListItem) => {
    setEditingItem(item);
    setModalPriceInput(String(item.harga || 0));
  };

  // Start inline editing
  const startInlineEdit = (item: PriceListItem) => {
    const key = `${item.id_bahan}___${item.model}___${item.ukuran}`;
    setInlineEditingKey(key);
    setInlinePriceValue(String(item.harga || 0));
  };

  // Tipe options formatted for SearchableSelect
  const tipeSelectOptions = useMemo(
    () => tipeOptions.map((t) => ({ value: t, label: t })),
    [tipeOptions]
  );

  // Model options formatted for SearchableSelect
  const modelSelectOptions = useMemo(
    () => modelOptions.map((m) => ({ value: m, label: m })),
    [modelOptions]
  );

  // Ukuran options formatted for SearchableSelect
  const ukuranSelectOptions = useMemo(
    () => ukuranOptions.map((u) => ({ value: u, label: u })),
    [ukuranOptions]
  );

  return (
    <DashboardLayout>
      <div className="space-y-6 pb-12">
        {/* Toast Notification */}
        {toast && (
          <div
            className={`fixed top-4 right-4 z-50 flex items-center space-x-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium animate-in fade-in slide-in-from-top-3 duration-200 ${
              toast.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-slate-600 ml-2"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Header Section */}
        <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center space-x-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600">
              <Tag className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-3">
                <h1 className="text-xl font-bold text-slate-800">Set Price List</h1>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200">
                  {totalItems.toLocaleString('id-ID')} Barang
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Pengaturan dan pembaruan harga barang dari <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-700">tb_stock</code> (kombinasi Tipe - Model - Ukuran).
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3 self-end md:self-auto">
            <button
              type="button"
              onClick={() => fetchData()}
              disabled={loading}
              className="flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 3 Filters Card: Tipe (id_bahan), Model, Ukuran */}
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
              <Filter className="w-4 h-4 text-emerald-600" />
              <span>Filter Barang (Tipe, Model, Ukuran)</span>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="flex items-center space-x-1.5 text-xs font-medium text-rose-600 hover:text-rose-700 hover:underline"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filter</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Filter 1: Tipe (= id_bahan) */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                1. Tipe / Bahan (<code className="text-slate-400 font-mono">id_bahan</code>)
              </label>
              <SearchableSelect
                options={tipeSelectOptions}
                value={selectedTipe}
                onChange={(val) => {
                  setSelectedTipe(val);
                  setPage(1);
                }}
                placeholder="-- Semua Tipe / Bahan --"
              />
            </div>

            {/* Filter 2: Model */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                2. Model (<code className="text-slate-400 font-mono">model</code>)
              </label>
              <SearchableSelect
                options={modelSelectOptions}
                value={selectedModel}
                onChange={(val) => {
                  setSelectedModel(val);
                  setPage(1);
                }}
                placeholder="-- Semua Model --"
              />
            </div>

            {/* Filter 3: Ukuran */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                3. Ukuran (<code className="text-slate-400 font-mono">ukuran</code>)
              </label>
              <SearchableSelect
                options={ukuranSelectOptions}
                value={selectedUkuran}
                onChange={(val) => {
                  setSelectedUkuran(val);
                  setPage(1);
                }}
                placeholder="-- Semua Ukuran --"
              />
            </div>

            {/* Quick Keyword Search Box */}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Cari Nama Barang / Keyword
              </label>
              <form onSubmit={handleSearchSubmit} className="relative flex items-center">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ketik & Enter (cth: STL SINGLET)..."
                  className="w-full text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                />
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setAppliedSearch('');
                      setPage(1);
                    }}
                    className="absolute right-2.5 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </form>
            </div>
          </div>
        </div>

        {/* Data Table Card */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-800 flex items-center space-x-2">
                <span>Daftar Harga Barang</span>
                <span className="text-xs font-normal text-slate-500">
                  (Menampilkan {items.length} dari {totalItems.toLocaleString('id-ID')} item)
                </span>
              </h2>
            </div>

            {/* Limit Selector */}
            <div className="flex items-center space-x-2 text-xs text-slate-500">
              <span>Tampilkan per halaman:</span>
              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg px-2 py-1 focus:outline-none focus:border-emerald-500 font-semibold"
              >
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/75 border-b border-slate-100 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4 w-12 text-center">No</th>
                  <th className="py-3 px-4 min-w-[280px]">Nama Barang (Tipe - Model - Ukuran)</th>
                  <th className="py-3 px-4 min-w-[160px] text-right">Harga (Rp)</th>
                  <th className="py-3 px-4 w-32 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  // Skeleton Loading Rows
                  Array.from({ length: 8 }).map((_, idx) => (
                    <tr key={`skeleton-${idx}`} className="animate-pulse">
                      <td className="py-3.5 px-4 text-center">
                        <div className="h-4 w-6 bg-slate-200 rounded mx-auto" />
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="h-4 w-64 bg-slate-200 rounded mb-1.5" />
                        <div className="h-3 w-40 bg-slate-100 rounded" />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="h-4 w-24 bg-slate-200 rounded ml-auto" />
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <div className="h-7 w-20 bg-slate-200 rounded mx-auto" />
                      </td>
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-12 text-center">
                      <div className="flex flex-col items-center justify-center text-slate-400">
                        <Boxes className="w-12 h-12 mb-3 text-slate-300 stroke-[1.5]" />
                        <p className="text-sm font-semibold text-slate-600">Tidak ada barang yang cocok</p>
                        <p className="text-xs text-slate-400 mt-1 max-w-sm">
                          Coba sesuaikan filter Tipe, Model, Ukuran, atau kata kunci pencarian Anda.
                        </p>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="mt-4 px-3 py-1.5 rounded-xl text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-all border border-emerald-200"
                          >
                            Reset Semua Filter
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  items.map((item, index) => {
                    const rowNo = (page - 1) * limit + index + 1;
                    const itemKey = `${item.id_bahan}___${item.model}___${item.ukuran}`;
                    const isInlineEditing = inlineEditingKey === itemKey;
                    const isUpdating = updatingId === itemKey;

                    return (
                      <tr
                        key={itemKey}
                        className="hover:bg-slate-50/70 transition-colors group"
                      >
                        {/* No */}
                        <td className="py-3.5 px-4 text-center font-semibold text-slate-400 text-xs">
                          {rowNo}
                        </td>

                        {/* Nama Barang */}
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-800 text-xs leading-snug">
                            {item.nama_barang}
                          </div>
                          <div className="flex items-center space-x-1.5 mt-1 flex-wrap gap-y-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                              Tipe: {item.id_bahan}
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                              Model: {item.model}
                            </span>
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-purple-50 text-purple-700 border border-purple-200">
                              Ukuran: {item.ukuran}
                            </span>
                          </div>
                        </td>

                        {/* Harga (Rp) */}
                        <td className="py-3.5 px-4 text-right">
                          {isInlineEditing ? (
                            <div className="flex items-center justify-end space-x-1.5">
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                                  Rp
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  value={inlinePriceValue}
                                  onChange={(e) => setInlinePriceValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleSavePrice(item, Number(inlinePriceValue), false);
                                    } else if (e.key === 'Escape') {
                                      setInlineEditingKey(null);
                                    }
                                  }}
                                  autoFocus
                                  className="w-32 text-right pl-7 pr-2.5 py-1.5 text-xs font-bold text-emerald-700 bg-white border-2 border-emerald-500 rounded-lg focus:outline-none shadow-xs"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => handleSavePrice(item, Number(inlinePriceValue), false)}
                                title="Simpan Harga (Enter)"
                                className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-all disabled:opacity-50"
                              >
                                {isUpdating ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setInlineEditingKey(null)}
                                title="Batal (Esc)"
                                className="p-1.5 rounded-lg bg-slate-200 text-slate-600 hover:bg-slate-300 transition-all"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div
                              onClick={() => startInlineEdit(item)}
                              className="inline-flex items-center justify-end space-x-1.5 cursor-pointer py-1 px-2 rounded-lg hover:bg-emerald-50 transition-colors group/price"
                              title="Klik untuk edit cepat harga"
                            >
                              <span className="font-bold text-xs text-emerald-700">
                                {formatRupiah(item.harga)}
                              </span>
                              <Edit3 className="w-3 h-3 text-slate-300 group-hover/price:text-emerald-600 transition-colors" />
                            </div>
                          )}
                        </td>

                        {/* Aksi */}
                        <td className="py-3.5 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-all cursor-pointer shadow-xs active:scale-95"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Ubah Harga</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <div className="p-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              Menampilkan{' '}
              <strong className="text-slate-800">
                {totalItems === 0 ? 0 : (page - 1) * limit + 1}
              </strong>{' '}
              -{' '}
              <strong className="text-slate-800">
                {Math.min(page * limit, totalItems)}
              </strong>{' '}
              dari <strong className="text-slate-800">{totalItems.toLocaleString('id-ID')}</strong> barang
            </div>

            <div className="flex items-center space-x-1.5">
              <button
                type="button"
                onClick={() => setPage(1)}
                disabled={page <= 1 || loading}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-medium hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                title="Halaman Pertama"
              >
                Pertama
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || loading}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                title="Sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <span className="px-3 py-1 font-semibold text-slate-800 bg-slate-100 rounded-lg">
                Halaman {page} / {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || loading}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                title="Berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPage(totalPages)}
                disabled={page >= totalPages || loading}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-medium hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                title="Halaman Terakhir"
              >
                Terakhir
              </button>
            </div>
          </div>
        </div>

        {/* Modal Ubah Harga */}
        {editingItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-100 overflow-hidden animate-in zoom-in-95 duration-200">
              {/* Modal Header */}
              <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/75">
                <div className="flex items-center space-x-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <DollarSign className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-800">Ubah Harga Barang</h3>
                    <p className="text-[11px] text-slate-500">Update harga pada tabel tb_stock</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  disabled={modalLoading}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 space-y-4">
                {/* Product Info Card */}
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/70 space-y-2">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Nama Barang:
                  </div>
                  <div className="text-xs font-bold text-slate-800 break-words">
                    {editingItem.nama_barang}
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/60 text-[11px]">
                    <div>
                      <span className="text-slate-400 block text-[10px]">Tipe</span>
                      <strong className="text-slate-700 truncate block">{editingItem.id_bahan}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Model</span>
                      <strong className="text-slate-700 truncate block">{editingItem.model}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Ukuran</span>
                      <strong className="text-slate-700 truncate block">{editingItem.ukuran}</strong>
                    </div>
                  </div>
                </div>

                {/* Current Price vs New Price */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs px-1">
                    <span className="text-slate-500 font-medium">Harga Saat Ini:</span>
                    <strong className="text-slate-700 font-bold">{formatRupiah(editingItem.harga)}</strong>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Harga Baru (Rp) <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                        Rp
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={modalPriceInput}
                        onChange={(e) => setModalPriceInput(e.target.value)}
                        placeholder="Masukkan harga baru..."
                        autoFocus
                        className="w-full pl-10 pr-4 py-2.5 text-sm font-bold text-slate-800 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                      />
                    </div>
                  </div>

                  {/* Quick Preset Buttons */}
                  <div className="flex items-center space-x-1.5 flex-wrap gap-y-1.5 pt-1">
                    <span className="text-[11px] font-semibold text-slate-400 mr-1">Cepat:</span>
                    {[1000, 5000, 10000, 50000].map((addVal) => (
                      <button
                        key={addVal}
                        type="button"
                        onClick={() => {
                          const curr = Number(modalPriceInput) || 0;
                          setModalPriceInput(String(curr + addVal));
                        }}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-all"
                      >
                        +{addVal.toLocaleString('id-ID')}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setModalPriceInput(String(editingItem.harga || 0))}
                      className="px-2 py-1 text-[11px] font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg transition-all ml-auto"
                    >
                      Reset
                    </button>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end space-x-2.5">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  disabled={modalLoading}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 transition-all disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={modalLoading}
                  onClick={() =>
                    handleSavePrice(editingItem, Number(modalPriceInput), true)
                  }
                  className="flex items-center space-x-2 px-5 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {modalLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Simpan Perubahan</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

