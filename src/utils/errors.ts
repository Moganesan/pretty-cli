/**
 * Error utilities using Node.js built-in DOMException
 * Replaces the deprecated 'node-domexception' package
 */

/**
 * Create a DOMException using Node.js built-in implementation
 * Available in Node.js v18+ (which you're using)
 */
export class ErrorUtils {
  /**
   * Create a DOMException with the given message and name
   */
  static createDOMException(message: string, name: string = 'Error'): DOMException {
    return new DOMException(message, name);
  }

  /**
   * Create a network error DOMException
   */
  static createNetworkError(message: string = 'Network error'): DOMException {
    return new DOMException(message, 'NetworkError');
  }

  /**
   * Create a timeout error DOMException
   */
  static createTimeoutError(message: string = 'Operation timed out'): DOMException {
    return new DOMException(message, 'TimeoutError');
  }

  /**
   * Create a not found error DOMException
   */
  static createNotFoundError(message: string = 'Resource not found'): DOMException {
    return new DOMException(message, 'NotFoundError');
  }

  /**
   * Create a permission error DOMException
   */
  static createPermissionError(message: string = 'Permission denied'): DOMException {
    return new DOMException(message, 'NotAllowedError');
  }

  /**
   * Create a validation error DOMException
   */
  static createValidationError(message: string = 'Validation failed'): DOMException {
    return new DOMException(message, 'TypeError');
  }

  /**
   * Check if an error is a DOMException
   */
  static isDOMException(error: any): error is DOMException {
    return error instanceof DOMException;
  }

  /**
   * Get error type from DOMException
   */
  static getErrorType(error: DOMException): string {
    return error.name;
  }

  /**
   * Create a user-friendly error message
   */
  static createUserFriendlyError(error: any): string {
    if (this.isDOMException(error)) {
      switch (error.name) {
        case 'NetworkError':
          return 'Network connection failed. Please check your internet connection.';
        case 'TimeoutError':
          return 'Operation timed out. Please try again.';
        case 'NotFoundError':
          return 'The requested resource was not found.';
        case 'NotAllowedError':
          return 'Permission denied. Please check your access rights.';
        case 'TypeError':
          return 'Invalid input provided. Please check your data.';
        default:
          return error.message || 'An unexpected error occurred.';
      }
    }
    
    return error.message || 'An unexpected error occurred.';
  }

  /**
   * Handle API errors with proper DOMException
   */
  static handleAPIError(error: any, context: string = 'API'): never {
    if (error instanceof DOMException) {
      throw error;
    }

    // Convert other errors to appropriate DOMException
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      throw this.createNetworkError(`${context} connection failed: ${error.message}`);
    }

    if (error.code === 'ETIMEDOUT') {
      throw this.createTimeoutError(`${context} request timed out: ${error.message}`);
    }

    if (error.status === 404) {
      throw this.createNotFoundError(`${context} resource not found: ${error.message}`);
    }

    if (error.status === 403) {
      throw this.createPermissionError(`${context} access denied: ${error.message}`);
    }

    if (error.status === 400) {
      throw this.createValidationError(`${context} invalid request: ${error.message}`);
    }

    // Default error
    throw this.createDOMException(`${context} error: ${error.message}`, 'Error');
  }

  /**
   * Handle file system errors with proper DOMException
   */
  static handleFileSystemError(error: any, filePath: string): never {
    if (error instanceof DOMException) {
      throw error;
    }

    // Convert file system errors to appropriate DOMException
    if (error.code === 'ENOENT') {
      throw this.createNotFoundError(`File not found: ${filePath}`);
    }

    if (error.code === 'EACCES') {
      throw this.createPermissionError(`Permission denied: ${filePath}`);
    }

    if (error.code === 'ENOSPC') {
      throw this.createDOMException(`No space left on device: ${filePath}`, 'QuotaExceededError');
    }

    if (error.code === 'EISDIR') {
      throw this.createDOMException(`Path is a directory: ${filePath}`, 'TypeError');
    }

    if (error.code === 'ENOTDIR') {
      throw this.createDOMException(`Path is not a directory: ${filePath}`, 'TypeError');
    }

    // Default file system error
    throw this.createDOMException(`File system error: ${error.message}`, 'Error');
  }

  /**
   * Handle database errors with proper DOMException
   */
  static handleDatabaseError(error: any, operation: string): never {
    if (error instanceof DOMException) {
      throw error;
    }

    // Convert database errors to appropriate DOMException
    if (error.code === 'SQLITE_CANTOPEN') {
      throw this.createNotFoundError(`Database file not found: ${operation}`);
    }

    if (error.code === 'SQLITE_READONLY') {
      throw this.createPermissionError(`Database is read-only: ${operation}`);
    }

    if (error.code === 'SQLITE_FULL') {
      throw this.createDOMException(`Database is full: ${operation}`, 'QuotaExceededError');
    }

    if (error.code === 'SQLITE_CONSTRAINT') {
      throw this.createValidationError(`Database constraint violation: ${operation}`);
    }

    // Default database error
    throw this.createDOMException(`Database error: ${error.message}`, 'Error');
  }
} 