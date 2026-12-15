import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import pool from '@/lib/db';
import { verifySessionToken } from '@/lib/auth';
import { RowDataPacket, ResultSetHeader } from 'mysql2';

export const dynamic = 'force-dynamic';

// GET /api/set-price-list
// Mengambil data barang unik dari tb_stock (GROUP BY id_bahan, model, ukuran) beserta harga dan filter
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const getOptions = searchParams.get('options') === 'true';

    // 1. Return options untuk 3 dropdown filter: Tipe (id_bahan), Model, dan Ukuran
    if (getOptions) {
      try {
        const [[tipeRows], [modelRows], [ukuranRows]] = await Promise.all([
          pool.query<RowDataPacket[]>(
            `SELECT DISTINCT id_bahan 
             FROM tb_stock 
             WHERE id_bahan IS NOT NULL AND TRIM(id_bahan) != '' 
             ORDER BY id_bahan ASC`
          ),
          pool.query<RowDataPacket[]>(
            `SELECT DISTINCT model 
             FROM tb_stock 
             WHERE model IS NOT NULL AND TRIM(model) != '' 
             ORDER BY model ASC`
          ),
          pool.query<RowDataPacket[]>(
            `SELECT DISTINCT ukuran 
             FROM tb_stock 
             WHERE ukuran IS NOT NULL AND TRIM(ukuran) != '' 
             ORDER BY ukuran ASC`
          ),
        ]);

        return NextResponse.json({
          success: true,
          options: {
            tipe: tipeRows.map((r) => String(r.id_bahan).trim()).filter(Boolean),
            model: modelRows.map((r) => String(r.model).trim()).filter(Boolean),
            ukuran: ukuranRows.map((r) => String(r.ukuran).trim()).filter(Boolean),
          },
        });
      } catch (optErr: any) {
        console.error('Fetch filter options error in set-price-list:', optErr);
        return NextResponse.json({
          success: false,
          options: { tipe: [], model: [], ukuran: [] },
        });
      }
    }

    // 2. Filter parameters (3 filter utama: Tipe/id_bahan, Model, Ukuran, serta pencarian kata kunci)
    const tipe = (searchParams.get('tipe') || searchParams.get('id_bahan') || '').trim();
    const model = (searchParams.get('model') || '').trim();
    const ukuran = (searchParams.get('ukuran') || '').trim();
    const search = (searchParams.get('search') || searchParams.get('q') || '').trim();

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(100, parseInt(searchParams.get('limit') || '25', 10)));
    const offset = (page - 1) * limit;

    const conditions: string[] = [
      "s.id_bahan IS NOT NULL AND TRIM(s.id_bahan) != ''",
      "s.model IS NOT NULL AND TRIM(s.model) != ''",
      "s.ukuran IS NOT NULL AND TRIM(s.ukuran) != ''",
    ];
    const params: any[] = [];

    if (tipe !== '') {
      conditions.push('s.id_bahan = ?');
      params.push(tipe);
    }

    if (model !== '') {
      conditions.push('s.model = ?');
      params.push(model);
    }

    if (ukuran !== '') {
      conditions.push('s.ukuran = ?');
      params.push(ukuran);
    }

    if (search !== '') {
      conditions.push(`(
        s.id_bahan LIKE ? 
        OR s.model LIKE ? 
        OR s.ukuran LIKE ? 
        OR CONCAT(s.id_bahan, '-', s.model, '-', s.ukuran) LIKE ?
      )`);
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    // 3. Count total unique items matching filters
    const countSql = `
      SELECT COUNT(*) as total FROM (
        SELECT s.id_bahan, s.model, s.ukuran
        FROM tb_stock s
        ${whereSql}
        GROUP BY s.id_bahan, s.model, s.ukuran
      ) as t
    `;
    const [countRows] = await pool.query<RowDataPacket[]>(countSql, params);
    const totalItems = Number(countRows[0]?.total || 0);
    const totalPages = Math.ceil(totalItems / limit) || 1;

    // 4. Fetch distinct items grouped by (id_bahan, model, ukuran) with price
    const dataSql = `
      SELECT 
        s.id_bahan,
        s.model,
        s.ukuran,
        CONCAT(s.id_bahan, '-', s.model, '-', s.ukuran) as nama_barang,
        MAX(COALESCE(s.harga, 0)) as harga,
        MAX(s.uom) as uom,
        SUM(COALESCE(s.stock, 0)) as total_stock
      FROM tb_stock s
      ${whereSql}
      GROUP BY s.id_bahan, s.model, s.ukuran
      ORDER BY s.id_bahan ASC, s.model ASC, s.ukuran ASC
      LIMIT ? OFFSET ?
    `;

    const [rows] = await pool.query<RowDataPacket[]>(dataSql, [...params, limit, offset]);

    return NextResponse.json({
      success: true,
      data: {
        items: rows.map((r) => ({
          id_bahan: r.id_bahan,
          model: r.model,
          ukuran: r.ukuran,
          nama_barang: r.nama_barang || `${r.id_bahan}-${r.model}-${r.ukuran}`,
          harga: Number(r.harga) || 0,
          uom: r.uom || 'PCS',
          total_stock: Number(r.total_stock) || 0,
        })),
        pagination: {
          page,
          limit,
          total_items: totalItems,
          total_pages: totalPages,
        },
      },
    });
  } catch (err: any) {
    console.error('Fetch error in /api/set-price-list:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal mengambil data price list: ' + (err.message || String(err)) },
      { status: 500 }
    );
  }
}

// PUT /api/set-price-list
// Mengupdate kolom harga di tb_stock untuk kombinasi id_bahan, model, dan ukuran
export async function PUT(req: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get('pos_session')?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized. Sesi login tidak valid.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));

    // Support batch update jika array items diberikan
    if (Array.isArray(body.items) && body.items.length > 0) {
      let updatedCount = 0;
      for (const item of body.items) {
        const id_bahan = String(item.id_bahan || '').trim();
        const model = String(item.model || '').trim();
        const ukuran = String(item.ukuran || '').trim();
        const harga = Number(item.harga);

        if (!id_bahan || !model || !ukuran || isNaN(harga) || harga < 0) {
          continue;
        }

        try {
          await pool.query(
            'UPDATE tb_stock SET harga = ?, sts = 0 WHERE id_bahan = ? AND model = ? AND ukuran = ?',
            [harga, id_bahan, model, ukuran]
          );
        } catch {
          await pool.query(
            'UPDATE tb_stock SET harga = ? WHERE id_bahan = ? AND model = ? AND ukuran = ?',
            [harga, id_bahan, model, ukuran]
          );
        }
        updatedCount++;
      }

      return NextResponse.json({
        success: true,
        message: `${updatedCount} harga barang berhasil diperbarui!`,
        updated_count: updatedCount,
      });
    }

    // Single item update
    const id_bahan = String(body.id_bahan || '').trim();
    const model = String(body.model || '').trim();
    const ukuran = String(body.ukuran || '').trim();
    const harga = Number(body.harga);

    if (!id_bahan || !model || !ukuran) {
      return NextResponse.json(
        { success: false, message: 'Tipe (id_bahan), Model, dan Ukuran harus lengkap!' },
        { status: 400 }
      );
    }

    if (isNaN(harga) || harga < 0) {
      return NextResponse.json(
        { success: false, message: 'Harga harus berupa angka valid (minimal 0)!' },
        { status: 400 }
      );
    }

    let affectedRows = 0;
    try {
      const [result]: any = await pool.query(
        'UPDATE tb_stock SET harga = ?, sts = 0 WHERE id_bahan = ? AND model = ? AND ukuran = ?',
        [harga, id_bahan, model, ukuran]
      );
      affectedRows = result.affectedRows;
    } catch {
      const [result]: any = await pool.query(
        'UPDATE tb_stock SET harga = ? WHERE id_bahan = ? AND model = ? AND ukuran = ?',
        [harga, id_bahan, model, ukuran]
      );
      affectedRows = result.affectedRows;
    }

    const nama_barang = `${id_bahan}-${model}-${ukuran}`;

    return NextResponse.json({
      success: true,
      message: `Harga untuk ${nama_barang} berhasil diupdate menjadi Rp ${harga.toLocaleString('id-ID')}!`,
      data: {
        id_bahan,
        model,
        ukuran,
        nama_barang,
        harga,
        affected_rows: affectedRows,
      },
    });
  } catch (err: any) {
    console.error('Update price error in /api/set-price-list:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal mengupdate harga: ' + (err.message || String(err)) },
      { status: 500 }
    );
  }
}

