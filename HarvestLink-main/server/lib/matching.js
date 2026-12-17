export async function lockCropMatching(client, crop) {
  const cropKey = crop.trim().toLowerCase();
  await client.query(
    'INSERT INTO crop_matching_locks (crop_key) VALUES ($1) ON CONFLICT (crop_key) DO NOTHING',
    [cropKey]
  );
  await client.query('SELECT crop_key FROM crop_matching_locks WHERE crop_key = $1 FOR UPDATE', [cropKey]);
}
