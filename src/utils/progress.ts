import cliProgress from 'cli-progress';
import ora from 'ora';

export class ProgressBar {
  private bar: cliProgress.SingleBar | null = null;
  private multibar: cliProgress.MultiBar | null = null;

  /**
   * Create a single progress bar
   */
  createSingleBar(format: string = 'progress [{bar}] {percentage}% | {value}/{total} | {task}'): cliProgress.SingleBar {
    this.bar = new cliProgress.SingleBar({
      format,
      barCompleteChar: '\u2588',
      barIncompleteChar: '\u2591',
      hideCursor: true,
      clearOnComplete: true,
    });
    return this.bar;
  }

  /**
   * Create a multi-bar progress display
   */
  createMultiBar(format: string = 'progress [{bar}] {percentage}% | {value}/{total} | {task}'): cliProgress.MultiBar {
    this.multibar = new cliProgress.MultiBar({
      format,
      barCompleteChar: '\u2588',
      barIncompleteChar: '\u2591',
      hideCursor: true,
      clearOnComplete: true,
    });
    return this.multibar;
  }

  /**
   * Start a progress bar for file operations
   */
  startFileProgress(totalFiles: number, description: string = 'Processing files'): cliProgress.SingleBar {
    const bar = this.createSingleBar();
    bar.start(totalFiles, 0, { task: description });
    return bar;
  }

  /**
   * Start a progress bar for token processing
   */
  startTokenProgress(totalTokens: number, description: string = 'Processing tokens'): cliProgress.SingleBar {
    const bar = this.createSingleBar();
    bar.start(totalTokens, 0, { task: description });
    return bar;
  }

  /**
   * Start a progress bar for AI operations
   */
  startAIProgress(description: string = 'AI processing'): cliProgress.SingleBar {
    const bar = this.createSingleBar('AI [{bar}] {task}');
    bar.start(100, 0, { task: description });
    return bar;
  }

  /**
   * Update AI progress with custom message
   */
  updateAIProgress(bar: cliProgress.SingleBar, progress: number, message: string): void {
    bar.update(progress, { task: message });
  }

  /**
   * Stop all progress bars
   */
  stop(): void {
    if (this.bar) {
      this.bar.stop();
      this.bar = null;
    }
    if (this.multibar) {
      this.multibar.stop();
      this.multibar = null;
    }
  }
}

/**
 * Utility functions for progress indicators
 */
export class ProgressUtils {
  /**
   * Show a simple spinner with message
   */
  static async withSpinner<T>(
    message: string,
    operation: () => Promise<T>,
    successMessage?: string
  ): Promise<T> {
    const spinner = ora(message).start();
    
    try {
      const result = await operation();
      spinner.succeed(successMessage || message);
      return result;
    } catch (error) {
      spinner.fail(`${message} failed`);
      throw error;
    }
  }

  /**
   * Show progress for file operations
   */
  static async withFileProgress<T>(
    files: string[],
    operation: (file: string, index: number) => Promise<T>,
    description: string = 'Processing files'
  ): Promise<T[]> {
    const progress = new ProgressBar();
    const bar = progress.startFileProgress(files.length, description);
    
    const results: T[] = [];
    
    try {
      for (let i = 0; i < files.length; i++) {
        const result = await operation(files[i], i);
        results.push(result);
        bar.increment();
      }
      bar.stop();
      return results;
    } catch (error) {
      bar.stop();
      throw error;
    }
  }

  /**
   * Show progress for AI operations
   */
  static async withAIProgress<T>(
    operation: (updateProgress: (progress: number, message: string) => void) => Promise<T>,
    description: string = 'AI processing'
  ): Promise<T> {
    const progress = new ProgressBar();
    const bar = progress.startAIProgress(description);
    
    try {
      const result = await operation((progress, message) => {
        bar.update(progress, { task: message });
      });
      bar.stop();
      return result;
    } catch (error) {
      bar.stop();
      throw error;
    }
  }
} 