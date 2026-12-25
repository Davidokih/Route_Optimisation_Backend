export { ConfigService } from './application/config.service';
export {
  DEFAULT_CONFIG,
  FIRST_SOLUTION_STRATEGIES,
  type FirstSolutionStrategy,
  STRATEGIES,
  type Strategy,
  type SystemConfig,
} from './domain/system-config';
export { MongoConfigRepository } from './infrastructure/mongo-config.repository';
export { settingsRoutes } from './presentation/settings.routes';
