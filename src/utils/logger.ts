import signale from 'signale';

/**
 * Logger utility using signale
 * Replaces the deprecated 'npmlog' package
 */
export class Logger {
  private static instance: Logger;
  private signale: signale.Signale;

  private constructor() {
    this.signale = new signale.Signale({
      scope: 'Pretty CLI',
      types: {
        success: {
          badge: '✅',
          color: 'green',
          label: 'success',
          logLevel: 'info'
        },
        error: {
          badge: '❌',
          color: 'red',
          label: 'error',
          logLevel: 'error'
        },
        warning: {
          badge: '⚠️',
          color: 'yellow',
          label: 'warning',
          logLevel: 'warn'
        },
        info: {
          badge: 'ℹ️',
          color: 'blue',
          label: 'info',
          logLevel: 'info'
        },
        debug: {
          badge: '🔍',
          color: 'magenta',
          label: 'debug',
          logLevel: 'debug'
        }
      }
    });
  }

  static getInstance(): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  // Success logging
  success(message: string, ...args: any[]): void {
    this.signale.success(message, ...args);
  }

  // Error logging
  error(message: string, ...args: any[]): void {
    this.signale.error(message, ...args);
  }

  // Warning logging
  warn(message: string, ...args: any[]): void {
    this.signale.warn(message, ...args);
  }

  // Info logging
  info(message: string, ...args: any[]): void {
    this.signale.info(message, ...args);
  }

  // Debug logging
  debug(message: string, ...args: any[]): void {
    this.signale.debug(message, ...args);
  }

  // Fatal logging
  fatal(message: string, ...args: any[]): void {
    this.signale.fatal(message, ...args);
  }

  // Note logging
  note(message: string, ...args: any[]): void {
    this.signale.note(message, ...args);
  }

  // Pending logging
  pending(message: string, ...args: any[]): void {
    this.signale.pending(message, ...args);
  }

  // Complete logging
  complete(message: string, ...args: any[]): void {
    this.signale.complete(message, ...args);
  }

  // Start logging
  start(message: string, ...args: any[]): void {
    this.signale.start(message, ...args);
  }

  // Watch logging
  watch(message: string, ...args: any[]): void {
    this.signale.watch(message, ...args);
  }

  // Log with custom scope
  scope(scope: string): signale.Signale {
    return this.signale.scope(scope);
  }

  // Create a new signale instance with custom configuration
  create(config?: signale.SignaleOptions): signale.Signale {
    return new signale.Signale(config);
  }

  // Async logging methods for compatibility
  async logAsync(message: string, level: 'success' | 'error' | 'warn' | 'info' | 'debug' = 'info'): Promise<void> {
    return new Promise((resolve) => {
      switch (level) {
        case 'success':
          this.success(message);
          break;
        case 'error':
          this.error(message);
          break;
        case 'warn':
          this.warn(message);
          break;
        case 'debug':
          this.debug(message);
          break;
        default:
          this.info(message);
      }
      resolve();
    });
  }
}

// Export a default logger instance
export const logger = Logger.getInstance();