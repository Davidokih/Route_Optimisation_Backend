/**
 * Composition root. The only file that knows every concrete adapter.
 *
 *   src/shared   - cross-cutting building blocks (config, errors, geo, db, http, realtime)
 *   src/modules  - one folder per feature: domain / application / infrastructure / presentation
 *
 * Business logic (domain + application) never imports a framework; swapping a
 * dependency means changing only the adapter wired here.
 */
import { createServer } from 'node:http';

import mongoose from 'mongoose';

import { AdminAccountDirectory, AdminUseCases, adminsRoutes, MongoAdminRepository, setupRoutes } from './modules/admins';
import { AuditService, auditRoutes, MongoAuditRepository } from './modules/audit';
import { AuthUseCases, authRoutes, JwtTokenService } from './modules/auth';
import { BenchmarkUseCases, benchmarksRoutes, MongoBenchmarkRepository } from './modules/benchmarks';
import { DispatcherAccountDirectory, DispatcherUseCases, dispatchersRoutes, MongoDispatcherRepository } from './modules/dispatchers';
import { FleetBroadcaster, fleetRoutes, MutationQueue, RedisFleetStateRepository, registerFleetSocket } from './modules/fleet';
import { GeocodingUseCases, geocodingRoutes, selectGeocodingProvider } from './modules/geocoding';
import { MetricsService, PerfHooksLoopLagMonitor } from './modules/monitoring';
import { NavigationUseCases, navigationRoutes, RedisTrafficStore, selectDirectionsProvider } from './modules/navigation';
import {
  CircuitBreaker,
  HttpRouteSolverGateway,
  InProcessRouteSolver,
  MongoSolverRunRepository,
  optimizationRoutes,
  ResilienceUseCases,
  RollingHorizonController,
} from './modules/optimization';
import { MongoOrderHistoryRepository, OrderUseCases, ordersRoutes } from './modules/orders';
import { MongoRiderProfileRepository, RiderAccountDirectory, RiderRegistryUseCases, ridersRoutes } from './modules/riders';
import { ConfigService, MongoConfigRepository, settingsRoutes } from './modules/settings';
import { registerSystemSocket, SystemUseCases, systemRoutes } from './modules/system';
import { registerRiderSocket, TrackingUseCases, trackingRoutes } from './modules/tracking';
import { loadEnv } from './shared/config/env';
import { TravelEstimator } from './shared/domain/geo';
import { createHttpApp } from './shared/http/app';
import { createGuards } from './shared/http/middleware';
import { connectMongo, disconnectMongo, MongoHealthProbe } from './shared/infrastructure/database/mongo';
import { createRedis } from './shared/infrastructure/database/redis';
import { createLogger, systemClock as clock } from './shared/infrastructure/logger';
import { createRequestLogger } from './shared/http/request-logger';
import { ScryptPasswordHasher } from './shared/infrastructure/security/scrypt-password.hasher';
import { SocketServer } from './shared/realtime/socket-server';

/** Bootstrap logger, replaced by the configured one as soon as the env is loaded. */
let rootLogger = createLogger({ level: 'info', pretty: true });

async function bootstrap() {
  const env = loadEnv();
  rootLogger = createLogger({ level: env.LOG_LEVEL, pretty: env.LOG_PRETTY, file: env.LOG_FILE });
  const logger = rootLogger.child({ module: 'app' });
  const log = (module: string) => rootLogger.child({ module });
  const corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim());
  logger.info('starting backend', { logLevel: env.LOG_LEVEL, logFile: env.LOG_FILE ?? null, node: process.version });

  // crashes and forgotten promise rejections always reach the logs
  process.on('unhandledRejection', (reason) => logger.error('unhandled promise rejection', { err: reason }));
  process.on('uncaughtException', (err) => {
    logger.fatal('uncaught exception, shutting down', { err });
    setTimeout(() => process.exit(1), 200);
  });

  /* ---------------- shared infrastructure ---------------- */
  const dbLog = log('database');
  mongoose.connection.on('disconnected', () => dbLog.error('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => dbLog.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err) => dbLog.error('MongoDB error', { err }));
  await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
  dbLog.info('MongoDB connected', { db: env.MONGODB_DB });
  const redis = createRedis(env.REDIS_URL);
  redis.on('error', (err) => dbLog.error('Redis error', { err }));
  redis.on('reconnecting', (ms: number) => dbLog.warn('Redis reconnecting', { inMs: ms }));
  redis.on('end', () => dbLog.error('Redis connection closed'));
  await redis.connect();
  dbLog.info('Redis connected', { url: env.REDIS_URL });

  const tokens = new JwtTokenService(env.JWT_SECRET, env.JWT_EXPIRES_IN);
  const guards = createGuards(tokens);
  const server = createServer();
  const sockets = new SocketServer(server, corsOrigins, tokens, log('socket'));
  const estimator = new TravelEstimator();

  /* ---------------- modules ---------------- */
  // audit + settings
  const audit = new AuditService(new MongoAuditRepository(), log('audit'));
  const config = new ConfigService(new MongoConfigRepository(), audit);
  const cfg = await config.load();

  // accounts: three separate collections / schemas (admins, dispatchers, riders)
  const hasher = new ScryptPasswordHasher();
  const adminRepo = new MongoAdminRepository();
  const admins = new AdminUseCases(adminRepo, hasher, audit);
  const dispatcherRepo = new MongoDispatcherRepository();
  const dispatchers = new DispatcherUseCases(dispatcherRepo, hasher, audit);
  const profiles = new MongoRiderProfileRepository();
  const auth = new AuthUseCases(
    [new AdminAccountDirectory(adminRepo), new DispatcherAccountDirectory(dispatcherRepo), new RiderAccountDirectory(profiles)],
    hasher,
    tokens,
    clock,
    log('auth'),
  );

  // fleet + monitoring
  const fleet = new RedisFleetStateRepository(redis, env.REDIS_PREFIX, log('redis'));
  const queue = new MutationQueue(log('queue'));
  const broadcaster = new FleetBroadcaster(fleet, sockets, log('broadcast'));
  const metrics = new MetricsService(new PerfHooksLoopLagMonitor());

  // optimization
  const breaker = new CircuitBreaker(cfg.cbFailureThreshold, cfg.cbOpenMs);
  config.onChange((c) => breaker.configure(c.cbFailureThreshold, c.cbOpenMs));
  const routeCalculator = new HttpRouteSolverGateway(env.ROUTE_CALCULATOR_URL, env.ROUTE_CALCULATOR_API_KEY, log('solver'));
  const solverRuns = new MongoSolverRunRepository();
  const controller = new RollingHorizonController({
    fleet, remoteSolver: routeCalculator, inProcessSolver: new InProcessRouteSolver(estimator), runs: solverRuns,
    publisher: sockets, broadcaster, config, metrics, breaker, queue, clock, logger: log('optimizer'), estimator,
  });
  const resilience = new ResilienceUseCases(breaker, routeCalculator, solverRuns, audit);

  // orders, riders, tracking
  const history = new MongoOrderHistoryRepository();
  const orders = new OrderUseCases({ fleet, history, config, metrics, queue, controller, broadcaster, estimator, clock, logger: log('orders') });
  // in-app navigation + fleet-learned traffic
  const navigation = new NavigationUseCases(
    selectDirectionsProvider({ mapboxToken: env.MAPBOX_TOKEN, osrmUrl: env.OSRM_URL }),
    new RedisTrafficStore(redis, env.REDIS_PREFIX),
    clock,
    log('navigation'),
  );
  logger.info(`Navigation directions provider: ${navigation.providerName}`);

  const tracking = new TrackingUseCases({
    fleet, profiles, history, config, metrics, queue, controller, broadcaster, publisher: sockets, estimator, clock, logger: log('tracking'),
    telemetryObservers: [navigation],
  });
  const riders = new RiderRegistryUseCases({ profiles, hasher, presence: tracking, fleet, queue, broadcaster, audit });

  // address autocomplete
  const geocoding = new GeocodingUseCases(
    selectGeocodingProvider({ googleMapsApiKey: env.GOOGLE_MAPS_API_KEY, mapboxToken: env.MAPBOX_TOKEN }),
    log('geocoding'),
  );
  logger.info(`Address search provider: ${geocoding.providerName}`);

  // benchmarks + system
  const benchmarks = new BenchmarkUseCases(new MongoBenchmarkRepository(), metrics, fleet, config, audit, clock);
  const system = new SystemUseCases({
    fleet, queue, broadcaster, metrics, breaker, controller, resilience, config, audit, publisher: sockets,
    database: new MongoHealthProbe(), logger: log('system'), startedAt: Date.now(),
  });

  // No administrator is ever auto-created: the owner creates the first super admin
  // through the admin console's setup screen or `npm run create-admin`.
  if (await admins.needsSetup()) {
    logger.warn('No administrator exists yet: open the admin console to create yours, or run `npm run create-admin`');
  }

  /* ---------------- presentation ---------------- */
  registerFleetSocket(sockets, fleet);
  registerSystemSocket(sockets, system);
  registerRiderSocket(sockets, tracking, log('tracking'));

  const app = createHttpApp(
    [
      setupRoutes(admins, env.SETUP_TOKEN),
      authRoutes(auth, guards),
      adminsRoutes(admins, guards),
      dispatchersRoutes(dispatchers, guards),
      ridersRoutes(riders, guards),
      trackingRoutes(tracking, guards),
      fleetRoutes(fleet, guards),
      ordersRoutes(orders, guards),
      geocodingRoutes(geocoding, guards),
      navigationRoutes(navigation, guards),
      optimizationRoutes(controller, resilience, guards),
      settingsRoutes(config, guards),
      benchmarksRoutes(benchmarks, guards),
      auditRoutes(audit, guards),
      systemRoutes(system, guards),
    ],
    corsOrigins,
    log('http'),
    createRequestLogger(rootLogger.raw),
  );
  server.on('request', app);

  system.startHeartbeat(2000);
  controller.start();
  server.listen(env.PORT, () => logger.info(`Backend listening on http://localhost:${env.PORT}`, { strategy: cfg.strategy }));

  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    system.stopHeartbeat();
    controller.stop();
    sockets.io.close();
    server.close();
    await Promise.allSettled([redis.quit(), disconnectMongo()]);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  rootLogger.fatal('backend failed to start', { err });
  setTimeout(() => process.exit(1), 200);
});
