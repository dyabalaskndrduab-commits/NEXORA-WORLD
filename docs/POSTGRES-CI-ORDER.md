# PostgreSQL CI execution order

The database migrations must run before the PostgreSQL persistence integration test. The migration runner applies every pending `NNN_*.sql` file in ascending order.

CI therefore performs:
1. npm install
2. npm run migrate (accounts, then private-room tables)
3. npm test (database-independent unit tests)
4. npm run test:integration (account + private-room persistence across a backend restart)
5. Android unit tests and debug APK build

This keeps local unit tests independent of a database while ensuring the hosted PostgreSQL integration test runs against the complete migrated schema.
