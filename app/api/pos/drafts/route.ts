import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import pool from '@/lib/db';
import { verifySessionToken } from '@/lib/auth';
import { RowDataPacket, ResultSetHeader } from 'mysql2';

export const dynamic = 'force-dynamic';

// GET /api/pos/drafts
// Mengambil seluruh transaksi yang statusnya masih DRAFT (status_keluar != 's' atau 'd') dari tb_barang_keluar
export async function GET(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get('pos_session')?.value;
    const session = token ? await verifySessionToken(token) : null;
    const isSuperAdmin = (session?.role || '').toLowerCase() === 'superadmin';
    const userBranch = session?.branch || session?.grup || '';

    const { searchParams } = new URL(request.url);
    const draftId = searchParams.get('id') || '';
    const cabangParam = searchParams.get('cabang') || '';

    let effectiveBranch = userBranch;
    if (isSuperAdmin) {
      effectiveBranch = cabangParam && cabangParam !== 'ALL' ? cabangParam : '';
    }

    let whereSql = `WHERE (a.status_keluar != 's' OR a.status_keluar IS NULL OR a.status_keluar = 'd' OR a.status = 'Draft') 
                    AND (a.sts_void IS NULL OR a.sts_void != 1)
                    AND (a.id_transaksi LIKE 'SO%' OR a.id_transaksi LIKE 'KRA%' OR a.no_id LIKE '%IK%')`;
    const params: any[] = [];

    if (draftId) {
      whereSql += ` AND a.id_transaksi = ?`;
      params.push(draftId);
    } else if (effectiveBranch) {
      whereSql += ` AND (a.id_cabang = ? 
                     OR a.id_cabang = (SELECT nama_cabang FROM tb_cabang WHERE id_cabang = ? LIMIT 1) 
                     OR (SELECT CAST(id_cabang AS CHAR) FROM tb_cabang WHERE nama_cabang = ? LIMIT 1) = a.id_cabang)`;
      params.push(effectiveBranch, effectiveBranch, effectiveBranch);
    }

    // 1. Fetch header rows
    const headerSql = `
      SELECT 
        a.id_transaksi,
        a.tgl_transaksi,
        a.id_customer,
        IFNULL(c.nama_customer, a.id_customer) AS nama_customer,
        c.diskon_lusin,
        a.sales,
        a.keterangan,
        a.akun,
        a.status_keluar,
        a.id_cabang,
        MAX(a.disc) AS disc,
        MAX(a.disc_invoice) AS disc_invoice,
        SUM(a.subtotal) AS subtotal_all,
        SUM(a.qty) AS total_pcs,
        COUNT(a.no_id) AS total_items
      FROM tb_barang_keluar a
      LEFT JOIN tb_customer c ON a.id_customer = c.id_customer
      ${whereSql}
      GROUP BY a.id_transaksi
      ORDER BY a.tgl_transaksi DESC, a.id_transaksi DESC
      LIMIT 100
    `;

    const [headerRows] = await pool.query<RowDataPacket[]>(headerSql, params);

    if (headerRows.length === 0) {
      return NextResponse.json({
        success: true,
        data: [],
      });
    }

    const txIds = headerRows.map((h) => h.id_transaksi);

    // 2. Fetch line items for these transactions
    const placeholders = txIds.map(() => '?').join(',');
    const itemsSql = `
      SELECT 
        bk.no_id,
        bk.id_transaksi,
        bk.id_bahan,
        bk.model,
        bk.ukuran,
        bk.qty,
        bk.uom,
        bk.harga,
        bk.subtotal
      FROM tb_barang_keluar bk
      WHERE bk.id_transaksi IN (${placeholders})
        AND (bk.sts_void IS NULL OR bk.sts_void != 1)
      ORDER BY bk.no_id ASC
    `;

    const [itemRows] = await pool.query<RowDataPacket[]>(itemsSql, txIds);

    // Group items by id_transaksi
    const itemsByTx: Record<string, any[]> = {};
    for (const item of itemRows) {
      if (!itemsByTx[item.id_transaksi]) {
        itemsByTx[item.id_transaksi] = [];
      }
      itemsByTx[item.id_transaksi].push(item);
    }

    // 3. Format as PendingCartItem objects
    const formattedDrafts = headerRows.map((h) => {
      const txItems = itemsByTx[h.id_transaksi] || [];
      const totalPcs = Number(h.total_pcs) || 0;
      const totalSubtotal = Number(h.subtotal_all) || 0;
      const discInvoice = Number(h.disc_invoice) || 0;
      const discCust = Number(h.disc) || 0;
      const grandTotal = Math.max(0, totalSubtotal - (discCust + discInvoice));

      // Format date
      let formattedDate = '';
      try {
        const d = new Date(h.tgl_transaksi);
        formattedDate = d.toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        formattedDate = String(h.tgl_transaksi || '');
      }

      // Aggregate cart items by unique variant (id_bahan ||| model ||| ukuran)
      const cartMap: Record<string, any> = {};
      for (const item of txItems) {
        const cartKey = `${item.id_bahan}|||${item.model}|||${item.ukuran}`;
        const qty = Number(item.qty) || 0;
        const subtotal = Number(item.subtotal) || 0;
        const harga = Number(item.harga) || 0;

        if (!cartMap[cartKey]) {
          cartMap[cartKey] = {
            id: cartKey,
            id_bahan: item.id_bahan,
            model: item.model,
            ukuran: item.ukuran,
            qty,
            uom: item.uom || 'PCS',
            harga,
            harga_base: harga,
            subtotal,
            max_stock: 9999,
          };
        } else {
          cartMap[cartKey].qty += qty;
          cartMap[cartKey].subtotal += subtotal;
        }
      }

      return {
        id: h.id_transaksi,
        id_transaksi: h.id_transaksi,
        isDbDraft: true,
        timestamp: formattedDate,
        customerId: h.id_customer || 'CASH',
        customerName: h.nama_customer || h.id_customer || 'CASH',
        keterangan: h.keterangan || '',
        paymentMethod: (h.akun || '').toUpperCase() === 'HUTANG' ? 'HUTANG' : 'CASH',
        selectedCashAccount: h.akun || 'CASH',
        discType: 'Rp',
        discInvoiceInput: discInvoice,
        discInvoiceCalculated: discInvoice,
        totalDiskonCustomer: discCust,
        cashAmount: 0,
        totalPcs,
        totalLusin: Math.round((totalPcs / 12) * 100) / 100,
        totalSubtotal,
        grandTotal,
        id_cabang: h.id_cabang || '',
        cart: Object.values(cartMap),
      };
    });

    return NextResponse.json({
      success: true,
      data: formattedDrafts,
    });
  } catch (error: any) {
    console.error('Error fetching POS drafts:', error);
    return NextResponse.json(
      { success: false, message: 'Gagal mengambil data draft transaksi: ' + (error.message || String(error)) },
      { status: 500 }
    );
  }
}

// DELETE /api/pos/drafts
// Membatalkan / menghapus draft transaksi dari tb_barang_keluar
export async function DELETE(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get('pos_session')?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized. Sesi login diperlukan.' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { success: false, message: 'ID transaksi wajib diisi.' },
        { status: 400 }
      );
    }

    // Set sts_void = 1 to void the draft
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tb_barang_keluar 
       SET sts_void = 1, sts = 0 
       WHERE id_transaksi = ? AND (status_keluar != 's' OR status_keluar IS NULL OR status_keluar = 'd')`,
      [id]
    );

    return NextResponse.json({
      success: true,
      message: `Draft transaksi ${id} berhasil dihapus.`,
      affectedRows: result.affectedRows,
    });
  } catch (error: any) {
    console.error('Error deleting draft:', error);
    return NextResponse.json(
      { success: false, message: 'Gagal menghapus draft: ' + (error.message || String(error)) },
      { status: 500 }
    );
  }
}

