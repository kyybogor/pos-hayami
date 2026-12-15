import { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

/**
 * Executes physical stock updates in tb_stock and total summary in tb_bahan
 * for an authorized ('s') stock opname transaction.
 */
export async function applyOpnameStockUpdates(
  connection: PoolConnection,
  id_inv_in: string,
  fallbackBranch: string,
  branchCode: string
) {
  const [allOpnameLines] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM inv_adjust_in WHERE id_inv_in = ?`,
    [id_inv_in]
  );

  for (const line of allOpnameLines) {
    // stock_change = qty baru (fisik), stock_opname = delta (bisa negatif/positif)
    const newStock = Number(line.stock_change) || 0;
    const delta = Number(line.stock_opname) || 0;
    const productName = String(line.id_product || '').trim();
    const modelStr = String(line.model || '').trim();
    const ukuranStr = String(line.ukuran || '').trim();
    const uomStr = String(line.uom || 'PCS').trim();
    const branchStr = String(line.id_cabang || fallbackBranch || '').trim();

    // 1. Update tb_stock — langsung SET ke qty baru (stock opname = fisik actual)
    // Coba match dengan nama cabang atau tanpa filter cabang
    let [updateResult] = await connection.query<ResultSetHeader>(
      `UPDATE tb_stock 
       SET stock = ?, sts = '0' 
       WHERE TRIM(id_bahan) = ?
         AND TRIM(model) = ? 
         AND TRIM(ukuran) = ?
         AND (TRIM(id_cabang) = ? OR id_cabang IS NULL OR id_cabang = '')`,
      [newStock, productName, modelStr, ukuranStr, branchStr]
    );

    // 1b. Jika tidak match dengan filter cabang, coba tanpa filter cabang
    if (updateResult.affectedRows === 0) {
      [updateResult] = await connection.query<ResultSetHeader>(
        `UPDATE tb_stock 
         SET stock = ?, sts = '0' 
         WHERE TRIM(id_bahan) = ?
           AND TRIM(model) = ? 
           AND TRIM(ukuran) = ?`,
        [newStock, productName, modelStr, ukuranStr]
      );
    }

    // 1c. Jika masih tidak ada di tb_stock, insert record baru
    if (updateResult.affectedRows === 0) {
      const [seqRows] = await connection.query<RowDataPacket[]>(
        `SELECT MAX(id) as maxId FROM tb_stock WHERE id LIKE 'SB%'`
      );
      const lastId = String(seqRows[0]?.maxId || 'SB0000000000');
      const numPart = lastId.replace(/\D/g, '');
      const nextSeq = (parseInt(numPart || '0', 10) + 1).toString().padStart(10, '0');
      const stockId = `SB${nextSeq}`;

      const formattedDate = line.inv_date
        ? new Date(line.inv_date).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];
      const randomBarcode = String(Math.floor(1000000 + Math.random() * 9000000));

      await connection.query(
        `INSERT INTO tb_stock (
          id, id_transaksi_stock, tgl_masuk, id_bahan, model, ukuran, 
          stock, stock_reserve, stock_retur, uom, harga, barcode, id_cabang, sts, image
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, '0', '')`,
        [
          stockId,
          id_inv_in,
          formattedDate,
          productName,
          modelStr || 'Diskon',
          ukuranStr || '#',
          newStock,
          uomStr || 'PCS',
          randomBarcode,
          branchStr || fallbackBranch,
        ]
      );
    }

    // 2. Update tb_bahan total summary (delta saja, karena ini penyesuaian)
    if (delta !== 0) {
      const qtyDozens = Math.round((delta / 12) * 100) / 100;
      await connection.query(
        `UPDATE tb_bahan 
         SET total_qty = total_qty + ?, total_pcs = total_pcs + ?, sts = '0' 
         WHERE TRIM(nama_bahan) = ? OR TRIM(id_bahan) = ?`,
        [qtyDozens, delta, productName, productName]
      );
    }
  }
}

/**
 * Reverts stock changes in tb_stock & tb_bahan if an authorized transaction is deleted.
 */
export async function revertOpnameStockUpdates(
  connection: PoolConnection,
  id_inv_in: string,
  fallbackBranch: string = ''
) {
  const [existingLines] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM inv_adjust_in WHERE id_inv_in = ?`,
    [id_inv_in]
  );

  for (const line of existingLines) {
    const stockAwal = Number(line.stock_awal) || 0;
    const delta = Number(line.stock_opname) || 0;
    const productName = String(line.id_product || '').trim();
    const modelStr = String(line.model || '').trim();
    const ukuranStr = String(line.ukuran || '').trim();
    const branchStr = String(line.id_cabang || fallbackBranch || '').trim();

    // Revert tb_stock: kembalikan ke stock_awal
    let [updateResult] = await connection.query<ResultSetHeader>(
      `UPDATE tb_stock 
       SET stock = ?
       WHERE TRIM(id_bahan) = ?
         AND TRIM(model) = ? 
         AND TRIM(ukuran) = ?
         AND (TRIM(id_cabang) = ? OR id_cabang IS NULL OR id_cabang = '')`,
      [stockAwal, productName, modelStr, ukuranStr, branchStr]
    );

    if (updateResult.affectedRows === 0) {
      await connection.query(
        `UPDATE tb_stock 
         SET stock = ?
         WHERE TRIM(id_bahan) = ?
           AND TRIM(model) = ? 
           AND TRIM(ukuran) = ?`,
        [stockAwal, productName, modelStr, ukuranStr]
      );
    }

    // Revert tb_bahan
    if (delta !== 0) {
      const qtyDozens = Math.round((delta / 12) * 100) / 100;
      await connection.query(
        `UPDATE tb_bahan 
         SET total_qty = total_qty - ?, total_pcs = total_pcs - ? 
         WHERE TRIM(nama_bahan) = ? OR TRIM(id_bahan) = ?`,
        [qtyDozens, delta, productName, productName]
      );
    }
  }
}
