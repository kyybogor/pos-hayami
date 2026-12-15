import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import pool from '@/lib/db';
import { verifySessionToken } from '@/lib/auth';
import { RowDataPacket } from 'mysql2';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const id_transaksi = decodeURIComponent(id);

    if (!id_transaksi) {
      return NextResponse.json(
        { success: false, message: 'ID Transaksi wajib diisi.' },
        { status: 400 }
      );
    }

    // Query main header and items
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT 
        bk.*,
        c.nama_customer,
        c.alamat_lengkap,
        c.kota,
        c.diskon_lusin,
        ak.bank AS nama_akun
       FROM tb_barang_keluar bk
       LEFT JOIN tb_customer c ON bk.id_customer = c.id_customer
       LEFT JOIN tb_akun ak ON bk.akun = ak.tipe
       WHERE bk.id_transaksi = ? AND (bk.sts_void IS NULL OR bk.sts_void != 1)
       ORDER BY bk.no_id ASC`,
      [id_transaksi]
    );

    if (rows.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Transaksi tidak ditemukan.' },
        { status: 404 }
      );
    }

    const header = {
      id_transaksi: rows[0].id_transaksi,
      tgl_transaksi: rows[0].tgl_transaksi,
      tgl_jatuh_tempo: rows[0].tgl_jatuh_tempo,
      jatuh_tempo: rows[0].jatuh_tempo,
      id_customer: rows[0].id_customer,
      nama_customer: rows[0].nama_customer || rows[0].id_customer || 'CASH',
      alamat_lengkap: rows[0].alamat_lengkap || '',
      kota: rows[0].kota || '',
      keterangan: rows[0].keterangan || '',
      sales: rows[0].sales || '',
      akun: rows[0].akun || 'CASH',
      nama_akun: rows[0].nama_akun || rows[0].akun || 'CASH',
      disc_invoice: Number(rows[0].disc_invoice) || 0,
      disc: Number(rows[0].disc) || 0,
      diskon_lusin: Number(rows[0].diskon_lusin) || 0,
      status_keluar: rows[0].status_keluar || '',
      status: rows[0].status || '',
      cash: Number(rows[0].cash) || 0,
      sisa_bayar: Number(rows[0].sisa_bayar) || 0,
      dibuat_oleh: rows[0].dibuat_oleh || 'admin',
      by_user_pajak: rows[0].by_user_pajak || 1,
    };

    const items = rows.map((r) => ({
      no_id: r.no_id,
      id_bahan: r.id_bahan,
      model: r.model,
      ukuran: r.ukuran,
      qty: r.qty,
      uom: r.uom,
      harga: r.harga,
      subtotal: r.subtotal,
    }));

    // Query split / payment records from tb_pembayaran
    const [payments] = await pool.query<RowDataPacket[]>(
      `SELECT no_id, metode, nominal, keterangan, dibuat_tgl FROM tb_pembayaran WHERE id_pembayaran = ? ORDER BY no_id ASC`,
      [id_transaksi]
    );

    return NextResponse.json({
      success: true,
      data: {
        header,
        items,
        payments,
      },
    });
  } catch (error: any) {
    console.error('Error fetching detail barang keluar:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'Gagal mengambil detail transaksi.' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const id_transaksi = decodeURIComponent(id || '').trim();
    if (!id_transaksi) {
      return NextResponse.json(
        { success: false, message: 'ID Transaksi wajib diisi.' },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const token = cookieStore.get('pos_session')?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized. Silakan login terlebih dahulu.' },
        { status: 401 }
      );
    }
    const updatedBy = session.id_user || session.nm_user || 'admin';

    const body = await request.json();
    const rawAkun = String(body?.akun || '').trim();
    const topHariInput = parseInt(String(body?.top_hari || 0), 10);
    const cashAmountInput = Number(body?.cash_amount) || 0;
    const splitPaymentsInput = Array.isArray(body?.split_payments) ? body.split_payments : [];

    if (!rawAkun) {
      return NextResponse.json(
        { success: false, message: 'Metode pembayaran wajib dipilih.' },
        { status: 400 }
      );
    }

    const upperAkun = rawAkun.toUpperCase();
    const isHutang = upperAkun === 'HUTANG' || upperAkun.startsWith('HUTANG');
    const isSplit = upperAkun === 'SPLIT';
    const akunValue = isHutang ? 'HUTANG' : isSplit ? 'SPLIT' : rawAkun;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [txRows] = await connection.query<RowDataPacket[]>(
        `SELECT
          DATE_FORMAT(MAX(tgl_transaksi), '%Y-%m-%d') AS tgl_date,
          MAX(id_customer) AS id_customer,
          MAX(id_cabang) AS id_cabang,
          MAX(status) AS current_status,
          SUM(subtotal) AS subtotal_all,
          MAX(disc) AS disc_cust,
          MAX(disc_invoice) AS disc_invoice
         FROM tb_barang_keluar
         WHERE id_transaksi = ? AND (sts_void IS NULL OR sts_void != 1)
         GROUP BY id_transaksi`,
        [id_transaksi]
      );

      if (txRows.length === 0) {
        await connection.rollback();
        return NextResponse.json(
          { success: false, message: 'Transaksi tidak ditemukan atau sudah dihapus.' },
          { status: 404 }
        );
      }

      const tx = txRows[0];
      const subtotalAll = Number(tx.subtotal_all) || 0;
      const grandTotal = Math.max(0, subtotalAll - ((Number(tx.disc_cust) || 0) + (Number(tx.disc_invoice) || 0)));
      const tglDateStr = tx.tgl_date || new Date().toISOString().slice(0, 10);
      const idCabang = tx.id_cabang || session.grup || session.branch || '';
      const idCustomer = tx.id_customer || 'CASH';

      // Validate split payments (same rules as POS checkout)
      const cleanSplits: { metode: string; nominal: number }[] = [];
      if (isSplit) {
        for (const sp of splitPaymentsInput) {
          const metode = String(sp?.metode || '').trim();
          const nominal = Number(sp?.nominal) || 0;
          if (!metode || nominal <= 0) {
            await connection.rollback();
            return NextResponse.json(
              { success: false, message: 'Metode dan nominal setiap split pembayaran harus valid (> Rp 0).' },
              { status: 400 }
            );
          }
          cleanSplits.push({ metode, nominal });
        }
        if (cleanSplits.length < 2) {
          await connection.rollback();
          return NextResponse.json(
            { success: false, message: 'SPLIT membutuhkan minimal 2 metode pembayaran.' },
            { status: 400 }
          );
        }
        const uniqueMethods = new Set(cleanSplits.map((s) => s.metode.toUpperCase()));
        if (uniqueMethods.size !== cleanSplits.length) {
          await connection.rollback();
          return NextResponse.json(
            { success: false, message: 'Pilihan metode pembayaran Split tidak boleh sama.' },
            { status: 400 }
          );
        }
        const totalSplit = cleanSplits.reduce((acc, s) => acc + s.nominal, 0);
        if (totalSplit < grandTotal) {
          await connection.rollback();
          return NextResponse.json(
            { success: false, message: 'Total nominal split pembayaran kurang dari total tagihan.' },
            { status: 400 }
          );
        }
      } else if (!isHutang && cashAmountInput > 0 && cashAmountInput < grandTotal) {
        await connection.rollback();
        return NextResponse.json(
          { success: false, message: 'Nominal bayar kurang dari total tagihan.' },
          { status: 400 }
        );
      }

      const topDays = isHutang ? (topHariInput > 0 ? topHariInput : 30) : 0;
      const baseDate = new Date(`${tglDateStr}T00:00:00`);
      const pad = (n: number) => String(n).padStart(2, '0');
      const formatYmd = (d: Date) =>
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const tglJatuhTempoStr = isHutang
        ? formatYmd(new Date(baseDate.getTime() + topDays * 24 * 60 * 60 * 1000))
        : tglDateStr;

      const nextStatus =
        tx.current_status === 'Retur'
          ? 'Retur'
          : isHutang
          ? 'Belum Lunas'
          : 'Lunas';
      const sisaBayar = isHutang ? 0 : grandTotal;
      const cashVal = isHutang
        ? 0
        : isSplit
        ? cleanSplits.reduce((acc, s) => acc + s.nominal, 0)
        : cashAmountInput || grandTotal;

      await connection.query(
        `UPDATE tb_barang_keluar
         SET akun = ?, status = ?, sisa_bayar = ?, cash = ?, jatuh_tempo = ?, tgl_jatuh_tempo = ?, sts = 0
         WHERE id_transaksi = ? AND (sts_void IS NULL OR sts_void != 1)`,
        [akunValue, nextStatus, sisaBayar, cashVal, topDays, tglJatuhTempoStr, id_transaksi]
      );

      // Replace payment rows in tb_pembayaran so reports & invoice print stay in sync
      await connection.query(
        `DELETE FROM tb_pembayaran WHERE id_pembayaran = ?`,
        [id_transaksi]
      );

      if (!isHutang) {
        if (isSplit) {
          for (const sp of cleanSplits) {
            await connection.query(
              `INSERT INTO tb_pembayaran (
                id_pembayaran, tgl_bayar, metode, nominal, keterangan, dibuat_oleh, dibuat_tgl, id_cabang, sts
              ) VALUES (?, ?, ?, ?, ?, ?, NOW(), ?, 1)`,
              [
                id_transaksi,
                tglDateStr,
                sp.metode,
                sp.nominal,
                `Split pembayaran ${sp.metode} ${id_transaksi}`,
                updatedBy,
                idCabang,
              ]
            );
          }
        } else {
          await connection.query(
            `INSERT INTO tb_pembayaran (
              id_pembayaran, tgl_bayar, metode, nominal, keterangan, dibuat_oleh, dibuat_tgl, id_cabang, sts
            ) VALUES (?, ?, ?, ?, ?, ?, NOW(), ?, 1)`,
            [
              id_transaksi,
              tglDateStr,
              akunValue,
              cashVal,
              `Pembayaran POS Transaksi ${id_transaksi} (${idCustomer})`,
              updatedBy,
              idCabang,
            ]
          );
        }
      }

      await connection.commit();
      return NextResponse.json({
        success: true,
        message: 'Metode pembayaran berhasil diubah!',
      });
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  } catch (error: any) {
    console.error('Error updating payment method:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'Gagal mengubah metode pembayaran.' },
      { status: 500 }
    );
  }
}
