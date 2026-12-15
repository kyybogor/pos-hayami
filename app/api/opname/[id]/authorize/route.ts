import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import pool from '@/lib/db';
import { verifySessionToken } from '@/lib/auth';
import { getBranchCode } from '@/lib/branch';
import { applyOpnameStockUpdates } from '@/lib/opname';
import { RowDataPacket } from 'mysql2';

// POST /api/opname/[id]/authorize
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const connection = await pool.getConnection();
  try {
    const resolvedParams = await params;
    const id_inv_in = resolvedParams.id;

    if (!id_inv_in) {
      return NextResponse.json(
        { success: false, message: 'ID Stock Opname tidak valid.' },
        { status: 400 }
      );
    }

    // Get current user session
    let currentUser = 'admin';
    let userBranch = 'TKA-JATINEGARA-JAKARTA';
    try {
      const cookieStore = await cookies();
      const token = cookieStore.get('pos_session')?.value;
      if (token) {
        const session = await verifySessionToken(token);
        if (session) {
          currentUser = session.nm_user || session.username || 'admin';
          userBranch = session.grup || session.branch || 'TKA-JATINEGARA-JAKARTA';
        }
      }
    } catch {}

    await connection.beginTransaction();

    // Check transaction existence
    const [existingRows] = await connection.query<RowDataPacket[]>(
      `SELECT status, id_cabang FROM inv_adjust_in WHERE id_inv_in = ? LIMIT 1`,
      [id_inv_in]
    );

    if (existingRows.length === 0) {
      await connection.rollback();
      return NextResponse.json(
        { success: false, message: 'Transaksi Stock Opname tidak ditemukan.' },
        { status: 404 }
      );
    }

    if (existingRows[0].status === 's') {
      await connection.rollback();
      return NextResponse.json(
        { success: false, message: 'Transaksi ini sudah di-otorisasi (Close) sebelumnya.' },
        { status: 400 }
      );
    }

    const branch = existingRows[0].id_cabang || userBranch || 'TKA-JATINEGARA-JAKARTA';
    const branchCode = getBranchCode(branch);
    const nowFormatted = new Date().toISOString().slice(0, 19).replace('T', ' ');

    // 1. Update status in inv_adjust_in to 's'
    await connection.query(
      `UPDATE inv_adjust_in 
       SET status = 's', change_by = ?, change_date = ? 
       WHERE id_inv_in = ?`,
      [currentUser, nowFormatted, id_inv_in]
    );

    // 2. Execute stock update in tb_stock & tb_bahan
    await applyOpnameStockUpdates(connection, id_inv_in, branch, branchCode);

    await connection.commit();

    return NextResponse.json({
      success: true,
      message: 'Stock Opname berhasil di-otorisasi! Stok di database (tb_stock) telah diperbarui.',
      id_inv_in,
    });
  } catch (error: any) {
    await connection.rollback();
    console.error('Authorize opname error:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'Gagal mengotorisasi Stock Opname.' },
      { status: 500 }
    );
  } finally {
    connection.release();
  }
}

