import pMemoize from 'p-memoize';

/**
 * Utility class for memoization and request deduplication
 * Replaces the deprecated 'inflight' package functionality
 */
export class MemoizeUtils {
  private static cache = new Map<string, Promise<any>>();

  /**
   * Memoize a function with a custom cache key
   * This replaces inflight's functionality of deduplicating concurrent requests
   */
  static memoize<T>(
    fn: (...args: any[]) => Promise<T>,
    getCacheKey: (...args: any[]) => string
  ): (...args: any[]) => Promise<T> {
    return pMemoize(fn, {
      cacheKey: getCacheKey,
      // Note: p-memoize doesn't support maxAge, it uses a Map-based cache
      // Cache entries persist until manually cleared or process ends
    });
  }

  /**
   * Memoize file operations to prevent duplicate reads
   */
  static memoizeFileRead<T>(
    fn: (filePath: string) => Promise<T>
  ): (filePath: string) => Promise<T> {
    return this.memoize(fn, (filePath: string) => `file:${filePath}`);
  }

  /**
   * Memoize API calls to prevent duplicate requests
   */
  static memoizeApiCall<T>(
    fn: (endpoint: string, params: any) => Promise<T>
  ): (endpoint: string, params: any) => Promise<T> {
    return this.memoize(fn, (endpoint: string, params: any) => 
      `api:${endpoint}:${JSON.stringify(params)}`
    );
  }

  /**
   * Memoize database queries to prevent duplicate reads
   */
  static memoizeDbQuery<T>(
    fn: (query: string, params: any[]) => Promise<T>
  ): (query: string, params: any[]) => Promise<T> {
    return this.memoize(fn, (query: string, params: any[]) => 
      `db:${query}:${JSON.stringify(params)}`
    );
  }

  /**
   * Clear all memoized cache
   */
  static clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  static getCacheStats(): { size: number } {
    return {
      size: this.cache.size,
    };
  }
}

/**
 * Utility for request deduplication (inflight replacement)
 */
export class RequestDeduplicator {
  private static pendingRequests = new Map<string, Promise<any>>();

  /**
   * Execute a function only once per key, returning the same promise for concurrent calls
   * This is the main functionality that inflight provided
   */
  static async deduplicate<T>(
    key: string,
    fn: () => Promise<T>
  ): Promise<T> {
    // If there's already a pending request for this key, return it
    if (this.pendingRequests.has(key)) {
      return this.pendingRequests.get(key)!;
    }

    // Create new promise for this request
    const promise = fn().finally(() => {
      // Clean up the pending request when it completes
      this.pendingRequests.delete(key);
    });

    // Store the promise
    this.pendingRequests.set(key, promise);

    return promise;
  }

  /**
   * Deduplicate file operations
   */
  static async deduplicateFileOperation<T>(
    filePath: string,
    operation: () => Promise<T>
  ): Promise<T> {
    return this.deduplicate(`file:${filePath}`, operation);
  }

  /**
   * Deduplicate API calls
   */
  static async deduplicateApiCall<T>(
    endpoint: string,
    params: any,
    operation: () => Promise<T>
  ): Promise<T> {
    const key = `api:${endpoint}:${JSON.stringify(params)}`;
    return this.deduplicate(key, operation);
  }

  /**
   * Deduplicate database queries
   */
  static async deduplicateDbQuery<T>(
    query: string,
    params: any[],
    operation: () => Promise<T>
  ): Promise<T> {
    const key = `db:${query}:${JSON.stringify(params)}`;
    return this.deduplicate(key, operation);
  }

  /**
   * Clear all pending requests
   */
  static clearPendingRequests(): void {
    this.pendingRequests.clear();
  }

  /**
   * Get pending requests count
   */
  static getPendingRequestsCount(): number {
    return this.pendingRequests.size;
  }
} 