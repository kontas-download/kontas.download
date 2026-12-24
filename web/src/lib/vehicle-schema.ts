import type Database from 'better-sqlite3';

const VERSION = '2026-12-vehicles-v1';

// Vehicles with their consumption norms, the trip log (kelionės lapai), fuel fills and the measured tank balance at a month's end.
// Additive only; nothing here posts to the general ledger (fuel is booked by its purchase).
export function migrateVehicles(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare('SELECT version FROM AppMigration WHERE version=?').get(VERSION)) return;
    db.exec(`CREATE TABLE IF NOT EXISTS Vehicle(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        plate TEXT NOT NULL, name TEXT NOT NULL,
        fuel TEXT NOT NULL CHECK(fuel IN ('PETROL','DIESEL','LPG','ELECTRIC')),
        startDate TEXT NOT NULL, startOdometer INTEGER NOT NULL, startTank REAL NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(companyId, plate));
      CREATE TABLE IF NOT EXISTS VehicleNorm(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        vehicleId INTEGER NOT NULL REFERENCES Vehicle(id) ON DELETE CASCADE,
        validFrom TEXT NOT NULL, norm REAL NOT NULL CHECK(norm>0), orderNo TEXT,
        PRIMARY KEY(vehicleId, validFrom));
      CREATE TABLE IF NOT EXISTS VehicleTrip(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        vehicleId INTEGER NOT NULL REFERENCES Vehicle(id) ON DELETE CASCADE,
        date TEXT NOT NULL, driver TEXT NOT NULL, route TEXT NOT NULL, purpose TEXT,
        odometerFrom INTEGER NOT NULL, odometerTo INTEGER NOT NULL CHECK(odometerTo>odometerFrom),
        private INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS VehicleTrip_vehicle ON VehicleTrip(vehicleId, date);
      CREATE TABLE IF NOT EXISTS VehicleFuel(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        vehicleId INTEGER NOT NULL REFERENCES Vehicle(id) ON DELETE CASCADE,
        date TEXT NOT NULL, quantity REAL NOT NULL CHECK(quantity>0), amount REAL NOT NULL CHECK(amount>=0),
        purchaseId INTEGER REFERENCES Purchase(id) ON DELETE SET NULL, note TEXT);
      CREATE INDEX IF NOT EXISTS VehicleFuel_vehicle ON VehicleFuel(vehicleId, date);
      CREATE INDEX IF NOT EXISTS VehicleFuel_purchase ON VehicleFuel(purchaseId);
      CREATE TABLE IF NOT EXISTS VehicleTank(
        companyId INTEGER NOT NULL REFERENCES Company(id) ON DELETE CASCADE,
        vehicleId INTEGER NOT NULL REFERENCES Vehicle(id) ON DELETE CASCADE,
        month TEXT NOT NULL, tankEnd REAL NOT NULL CHECK(tankEnd>=0),
        PRIMARY KEY(vehicleId, month));`);
    db.prepare("INSERT INTO AppMigration VALUES(?,datetime('now'))").run(VERSION);
  }).immediate();
}
