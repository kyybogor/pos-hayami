import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import pool from '@/lib/db';
import { verifySessionToken } from '@/lib/auth';
import { getBranchCode } from '@/lib/branch';
import { applyOpnameStockUpdates } from '@/lib/opname';
import { RowDataPacket } from 'mysql2';

// Helper to generate Next Header Opname ID (e.g. OP-1126-0001)
async function generateNextOpnameId(): Promise<string> {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  // Format: OP-MMYY-SEQUENCE, search all patterns for this month
  const prefixNew = `OP-${mm}${yy}-%`;
  const prefixOld = `OP-${yy}${mm}%`;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id_inv_in FROM inv_adjust_in 
     WHERE id_inv_in LIKE ? OR id_inv_in LIKE ?
     ORDER BY id_inv_in DESC LIMIT 100`,
    [prefixNew, prefixOld]
  );

  let maxSeq = 0;
  for (const row of rows) {
    const id = String(row.id_inv_in || '');
    // Match trailing number sequence
    const match = id.match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num < 100000 && num > maxSeq) {
        maxSeq = num;
      }
    }
  }

  const sequence = maxSeq + 1;
  return `OP-${mm}${yy}-${String(sequence).padStart(4, '0')}`;
}

// Helper to generate Line Item Opname ID (e.g. IP-1126-0001)
async function generateNextLineOpnameId(): Promise<string> {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const prefixNew = `IP-${mm}${yy}-%`;
  const prefixOld = `IP${mm}${yy}%`;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT inv_in_id FROM inv_adjust_in 
     WHERE inv_in_id LIKE ? OR inv_in_id LIKE ?
     ORDER BY inv_in_id DESC LIMIT 100`,
    [prefixNew, prefixOld]
  );

  let maxSeq = 0;
  for (const row of rows) {
    const id = String(row.inv_in_id || '');
    const match = id.match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num < 100000 && num > maxSeq) {
        maxSeq = num;
      }
    }
  }

  const sequence = maxSeq + 1;
  return `IP-${mm}${yy}-${String(sequence).padStart(4, '0')}`;
}

// POST /api/opname/save
export async function POST(req: Request) {
  const connection = await pool.getConnection();
  try {
    const body = await req.json();
    let {
      id_inv_in,
      inv_date,
      keterangan,
      status, // 'd' (Draft) or 's' (Close / Authorized)
      items, // array of { inv_in_id, id_product, model, ukuran, uom, stock_awal, stock_change }
      id_cabang,
      create_by,
    } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Detail barang opname tidak boleh kosong.' },
        { status: 400 }
      );
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const formattedDate = inv_date || todayStr;
    const currentStatus = status === 's' ? 's' : 'd';
    
    let branch = id_cabang || '';
    if (!branch) {
      try {
        const cookieStore = await cookies();
        const token = cookieStore.get('pos_session')?.value;
        if (token) {
          const session = await verifySessionToken(token);
          if (session) {
            branch = session.grup || session.branch || '';
          }
        }
      } catch (e) {}
    }
    if (!branch) {
      branch = 'TKA-JATINEGARA-JAKARTA';
    }

    const branchCode = getBranchCode(branch);

    await connection.beginTransaction();

    // Generate new Header ID if empty or 'new'
    const isNew = !id_inv_in || id_inv_in === 'new';
    if (isNew) {
      id_inv_in = await generateNextOpnameId();
    }

    // Delete existing lines for this header before re-inserting items
    if (!isNew) {
      // Check if it was already authorized
      const [existingStatusRows] = await connection.query<RowDataPacket[]>(
        `SELECT status FROM inv_adjust_in WHERE id_inv_in = ? LIMIT 1`,
        [id_inv_in]
      );
      if (existingStatusRows.length > 0 && existingStatusRows[0].status === 's') {
        await connection.rollback();
        return NextResponse.json(
          { success: false, message: 'Transaksi yang sudah di-otorisasi (Close) tidak dapat diubah kembali.' },
          { status: 400 }
        );
      }

      await connection.query(`DELETE FROM inv_adjust_in WHERE id_inv_in = ?`, [id_inv_in]);
    }

    // Insert line items
    const nowFormatted = new Date().toISOString().slice(0, 19).replace('T', ' ');

    // Get starting sequence for line IDs once, then increment manually
    const lineIdBase = await generateNextLineOpnameId();
    const lineIdMatch = lineIdBase.match(/^(IP-\d{4}-)(\d+)$/);
    const lineIdPrefix = lineIdMatch ? lineIdMatch[1] : `IP-${String(new Date().getMonth()+1).padStart(2,'0')}${String(new Date().getFullYear()).slice(-2)}-`;
    let lineSeq = lineIdMatch ? parseInt(lineIdMatch[2], 10) : 1;

    for (const item of items) {
      const inv_in_id = `${lineIdPrefix}${String(lineSeq).padStart(4, '0')}`;
      lineSeq++;

      const id_product = item.id_product || item.nama_bahan || '';
      const model = item.model || 'Diskon';
      const ukuran = item.ukuran || '';
      const uom = item.uom || 'PCS';
      const stock_awal = Number(item.stock_awal) || 0;
      const stock_change = Number(item.stock_change) || 0;
      const stock_opname = stock_change - stock_awal; // delta

      await connection.query(
        `INSERT INTO inv_adjust_in (
          inv_in_id,
          id_inv_in,
          inv_date,
          status,
          id_product,
          model,
          ukuran,
          uom,
          stock_awal,
          stock_change,
          stock_opname,
          keterangan,
          create_by,
          create_date,
          id_cabang,
          by_user_pajak
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          inv_in_id,
          id_inv_in,
          formattedDate,
          currentStatus,
          id_product,
          model,
          ukuran,
          uom,
          stock_awal,
          stock_change,
          stock_opname,
          keterangan || '',
          create_by || 'admin',
          nowFormatted,
          branch,
          '1',
        ]
      );
    }

    // IF AUTHORIZED ('s'): Execute physical stock updates in tb_stock & tb_bahan
    if (currentStatus === 's') {
      await applyOpnameStockUpdates(connection, id_inv_in, branch, branchCode);
    }

    await connection.commit();

    return NextResponse.json({
      success: true,
      message:
        currentStatus === 's'
          ? 'Stock Opname berhasil di-otorisasi! Stok di database (tb_stock) telah diperbarui.'
          : 'Draft opname berhasil disimpan! (Catatan: Stok fisik di tb_stock belum berubah sampai transaksi di-Otorisasi)',
      id_inv_in,
    });
  } catch (error: any) {
    await connection.rollback();
    console.error('Save opname error:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'Gagal menyimpan transaksi Stock Opname.' },
      { status: 500 }
    );
  } finally {
    connection.release();
  }
}
