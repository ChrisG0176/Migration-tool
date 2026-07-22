export interface CsvHost {
  hostname: string;
  ipAddress: string;
  macAddress?: string;
  assetType: string;
  roles: string[];
}

export class CsvImporter {
  static parse(csv: string): CsvHost[] {
    const lines = csv.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];

    return lines.slice(1).map((line) => {
      const parts = line.split(',');
      const hostname = (parts[0] ?? '').trim();
      const ipAddress = (parts[1] ?? '').trim();
      const macAddress = (parts[2] ?? '').trim() || undefined;
      const assetType = (parts[3] ?? 'unknown').trim();
      const rolesRaw = (parts[4] ?? '').trim();
      const roles = rolesRaw ? rolesRaw.split(';').map((r) => r.trim()).filter(Boolean) : [];
      return { hostname, ipAddress, macAddress, assetType, roles };
    });
  }
}
