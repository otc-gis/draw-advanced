/**
 * UndoManager - Global undo/redo system for draw-advanced widget
 *
 * This manager tracks all drawing operations across the widget, not just
 * SketchViewModel-managed actions. It intercepts and records every graphic
 * modification to provide true global undo/redo functionality.
 */

import Graphic from 'esri/Graphic';
import GraphicsLayer from 'esri/layers/GraphicsLayer';

/**
 * Operation types that can be undone/redone
 */
export enum OperationType {
  ADD_GRAPHIC = 'ADD_GRAPHIC',
  REMOVE_GRAPHIC = 'REMOVE_GRAPHIC',
  UPDATE_GRAPHIC = 'UPDATE_GRAPHIC',
  UPDATE_SYMBOL = 'UPDATE_SYMBOL',
  UPDATE_GEOMETRY = 'UPDATE_GEOMETRY',
  UPDATE_ATTRIBUTES = 'UPDATE_ATTRIBUTES',
  BATCH_ADD = 'BATCH_ADD',
  BATCH_REMOVE = 'BATCH_REMOVE',
  CLEAR_ALL = 'CLEAR_ALL'
}

/**
 * Data structure for storing operation details
 */
export interface OperationData {
  graphic?: __esri.Graphic;
  graphics?: __esri.Graphic[];
  graphicId?: string;
  graphicIds?: string[];
  layer?: GraphicsLayer;
  index?: number;
  indices?: number[];
  previousState?: any;
  newState?: any;
  relatedGraphics?: __esri.Graphic[]; // For graphics with buffers/labels
  relatedIds?: string[];
}

/**
 * Structure for an undoable operation
 */
export interface UndoOperation {
  id: string;
  type: OperationType;
  timestamp: number;
  description: string;
  data: OperationData;
}

/**
 * Callback type for state change notifications
 */
export type UndoStateCallback = (canUndo: boolean, canRedo: boolean) => void;

/**
 * Serializes a graphic to a plain object for storage
 */
function serializeGraphic(graphic: __esri.Graphic): any {
  if (!graphic) return null;

  try {
    return {
      geometry: graphic.geometry?.toJSON?.() ?? null,
      symbol: graphic.symbol?.toJSON?.() ?? null,
      attributes: graphic.attributes ? { ...graphic.attributes } : {},
      visible: graphic.visible
    };
  } catch (e) {
    console.warn('Error serializing graphic:', e);
    return null;
  }
}

/**
 * Deserializes a plain object back to a Graphic
 */
function deserializeGraphic(data: any): __esri.Graphic | null {
  if (!data) return null;

  try {
    return Graphic.fromJSON({
      geometry: data.geometry,
      symbol: data.symbol,
      attributes: data.attributes
    });
  } catch (e) {
    console.warn('Error deserializing graphic:', e);
    return null;
  }
}

/**
 * UndoManager class - manages global undo/redo for the draw widget
 */
export class UndoManager {
  private undoStack: UndoOperation[] = [];
  private redoStack: UndoOperation[] = [];
  private maxHistory: number;
  private onStateChange: UndoStateCallback | null = null;
  private layer: GraphicsLayer | null = null;
  private isUndoRedoInProgress: boolean = false;

  constructor(maxHistory: number = 50) {
    this.maxHistory = maxHistory;
  }

  /**
   * Set the graphics layer to operate on
   */
  setLayer(layer: GraphicsLayer): void {
    this.layer = layer;
  }

  /**
   * Set callback for state changes (called when canUndo/canRedo changes)
   */
  setStateChangeCallback(callback: UndoStateCallback): void {
    this.onStateChange = callback;
  }

  /**
   * Generate unique operation ID
   */
  private generateId(): string {
    return `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * Notify listeners of state change
   */
  private notifyStateChange(): void {
    if (this.onStateChange) {
      this.onStateChange(this.canUndo(), this.canRedo());
    }
  }

  /**
   * Check if undo is in progress (to prevent re-recording operations)
   */
  isPerformingUndoRedo(): boolean {
    return this.isUndoRedoInProgress;
  }

  /**
   * Record an ADD_GRAPHIC operation
   */
  recordAdd(graphic: __esri.Graphic, description?: string): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphic) return;

    const uniqueId = graphic.attributes?.uniqueId || `temp_${Date.now()}`;

    // Get related graphics (buffer, measurement label)
    const relatedGraphics: __esri.Graphic[] = [];
    const relatedIds: string[] = [];

    const ext = graphic as any;
    if (ext.bufferGraphic) {
      relatedGraphics.push(ext.bufferGraphic);
      if (ext.bufferGraphic.attributes?.uniqueId) {
        relatedIds.push(ext.bufferGraphic.attributes.uniqueId);
      }
    }
    if (ext.measure?.graphic) {
      relatedGraphics.push(ext.measure.graphic);
      if (ext.measure.graphic.attributes?.uniqueId) {
        relatedIds.push(ext.measure.graphic.attributes.uniqueId);
      }
    }

    const operation: UndoOperation = {
      id: this.generateId(),
      type: OperationType.ADD_GRAPHIC,
      timestamp: Date.now(),
      description: description || `Add ${graphic.attributes?.name || 'graphic'}`,
      data: {
        graphic: graphic,
        graphicId: uniqueId,
        previousState: serializeGraphic(graphic),
        relatedGraphics: relatedGraphics.length > 0 ? relatedGraphics : undefined,
        relatedIds: relatedIds.length > 0 ? relatedIds : undefined
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Record a REMOVE_GRAPHIC operation
   */
  recordRemove(graphic: __esri.Graphic, description?: string): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphic) return;

    const uniqueId = graphic.attributes?.uniqueId || `temp_${Date.now()}`;

    // Capture related graphics before removal
    const relatedGraphics: __esri.Graphic[] = [];
    const relatedIds: string[] = [];

    const ext = graphic as any;
    if (ext.bufferGraphic) {
      relatedGraphics.push(ext.bufferGraphic);
      if (ext.bufferGraphic.attributes?.uniqueId) {
        relatedIds.push(ext.bufferGraphic.attributes.uniqueId);
      }
    }
    if (ext.measure?.graphic) {
      relatedGraphics.push(ext.measure.graphic);
      if (ext.measure.graphic.attributes?.uniqueId) {
        relatedIds.push(ext.measure.graphic.attributes.uniqueId);
      }
    }

    // Store index for proper restoration
    const index = this.layer?.graphics?.indexOf(graphic) ?? -1;

    const operation: UndoOperation = {
      id: this.generateId(),
      type: OperationType.REMOVE_GRAPHIC,
      timestamp: Date.now(),
      description: description || `Remove ${graphic.attributes?.name || 'graphic'}`,
      data: {
        graphic: graphic,
        graphicId: uniqueId,
        index: index,
        previousState: serializeGraphic(graphic),
        relatedGraphics: relatedGraphics.length > 0 ? relatedGraphics : undefined,
        relatedIds: relatedIds.length > 0 ? relatedIds : undefined
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Record an UPDATE_GRAPHIC operation (geometry, symbol, or attributes change)
   */
  recordUpdate(
    graphic: __esri.Graphic,
    previousState: any,
    newState: any,
    updateType: OperationType = OperationType.UPDATE_GRAPHIC,
    description?: string
  ): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphic) return;

    const uniqueId = graphic.attributes?.uniqueId || `temp_${Date.now()}`;

    const operation: UndoOperation = {
      id: this.generateId(),
      type: updateType,
      timestamp: Date.now(),
      description: description || `Update ${graphic.attributes?.name || 'graphic'}`,
      data: {
        graphic: graphic,
        graphicId: uniqueId,
        previousState: previousState,
        newState: newState
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Record a BATCH_ADD operation (multiple graphics added at once)
   */
  recordBatchAdd(graphics: __esri.Graphic[], description?: string): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphics || graphics.length === 0) return;

    const graphicIds = graphics.map(g => g.attributes?.uniqueId || `temp_${Date.now()}`);

    const operation: UndoOperation = {
      id: this.generateId(),
      type: OperationType.BATCH_ADD,
      timestamp: Date.now(),
      description: description || `Add ${graphics.length} graphics`,
      data: {
        graphics: graphics,
        graphicIds: graphicIds,
        previousState: graphics.map(g => serializeGraphic(g))
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Record a BATCH_REMOVE operation (multiple graphics removed at once)
   */
  recordBatchRemove(graphics: __esri.Graphic[], description?: string): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphics || graphics.length === 0) return;

    const graphicIds = graphics.map(g => g.attributes?.uniqueId || `temp_${Date.now()}`);
    const indices = graphics.map(g => this.layer?.graphics?.indexOf(g) ?? -1);

    const operation: UndoOperation = {
      id: this.generateId(),
      type: OperationType.BATCH_REMOVE,
      timestamp: Date.now(),
      description: description || `Remove ${graphics.length} graphics`,
      data: {
        graphics: graphics,
        graphicIds: graphicIds,
        indices: indices,
        previousState: graphics.map(g => serializeGraphic(g))
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Record a CLEAR_ALL operation
   */
  recordClearAll(graphics: __esri.Graphic[], description?: string): void {
    if (this.isUndoRedoInProgress) return;
    if (!graphics || graphics.length === 0) return;

    const operation: UndoOperation = {
      id: this.generateId(),
      type: OperationType.CLEAR_ALL,
      timestamp: Date.now(),
      description: description || 'Clear all drawings',
      data: {
        graphics: [...graphics], // Clone the array
        graphicIds: graphics.map(g => g.attributes?.uniqueId || `temp_${Date.now()}`),
        previousState: graphics.map(g => serializeGraphic(g))
      }
    };

    this.pushOperation(operation);
  }

  /**
   * Push an operation to the undo stack
   */
  private pushOperation(operation: UndoOperation): void {
    // Clear redo stack when new operation is recorded
    this.redoStack = [];

    // Add to undo stack
    this.undoStack.push(operation);

    // Trim if over max history
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }

    this.notifyStateChange();
  }

  /**
   * Check if undo is available
   */
  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /**
   * Check if redo is available
   */
  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /**
   * Perform undo operation
   */
  undo(): boolean {
    if (!this.canUndo() || !this.layer) return false;

    this.isUndoRedoInProgress = true;

    try {
      const operation = this.undoStack.pop()!;

      switch (operation.type) {
        case OperationType.ADD_GRAPHIC:
          this.undoAdd(operation);
          break;
        case OperationType.REMOVE_GRAPHIC:
          this.undoRemove(operation);
          break;
        case OperationType.UPDATE_GRAPHIC:
        case OperationType.UPDATE_SYMBOL:
        case OperationType.UPDATE_GEOMETRY:
        case OperationType.UPDATE_ATTRIBUTES:
          this.undoUpdate(operation);
          break;
        case OperationType.BATCH_ADD:
          this.undoBatchAdd(operation);
          break;
        case OperationType.BATCH_REMOVE:
          this.undoBatchRemove(operation);
          break;
        case OperationType.CLEAR_ALL:
          this.undoClearAll(operation);
          break;
      }

      // Move to redo stack
      this.redoStack.push(operation);

      this.notifyStateChange();
      return true;
    } catch (error) {
      console.error('Error during undo:', error);
      return false;
    } finally {
      this.isUndoRedoInProgress = false;
    }
  }

  /**
   * Perform redo operation
   */
  redo(): boolean {
    if (!this.canRedo() || !this.layer) return false;

    this.isUndoRedoInProgress = true;

    try {
      const operation = this.redoStack.pop()!;

      switch (operation.type) {
        case OperationType.ADD_GRAPHIC:
          this.redoAdd(operation);
          break;
        case OperationType.REMOVE_GRAPHIC:
          this.redoRemove(operation);
          break;
        case OperationType.UPDATE_GRAPHIC:
        case OperationType.UPDATE_SYMBOL:
        case OperationType.UPDATE_GEOMETRY:
        case OperationType.UPDATE_ATTRIBUTES:
          this.redoUpdate(operation);
          break;
        case OperationType.BATCH_ADD:
          this.redoBatchAdd(operation);
          break;
        case OperationType.BATCH_REMOVE:
          this.redoBatchRemove(operation);
          break;
        case OperationType.CLEAR_ALL:
          this.redoClearAll(operation);
          break;
      }

      // Move back to undo stack
      this.undoStack.push(operation);

      this.notifyStateChange();
      return true;
    } catch (error) {
      console.error('Error during redo:', error);
      return false;
    } finally {
      this.isUndoRedoInProgress = false;
    }
  }

  /**
   * Undo an ADD operation (remove the graphic)
   */
  private undoAdd(operation: UndoOperation): void {
    const { graphic, relatedGraphics } = operation.data;

    if (graphic && this.layer.graphics.includes(graphic)) {
      this.layer.remove(graphic);
    }

    // Also remove related graphics (buffer, measurement label)
    if (relatedGraphics) {
      relatedGraphics.forEach(rg => {
        if (rg && this.layer.graphics.includes(rg)) {
          this.layer.remove(rg);
        }
      });
    }
  }

  /**
   * Redo an ADD operation (add the graphic back)
   */
  private redoAdd(operation: UndoOperation): void {
    const { graphic, relatedGraphics } = operation.data;

    if (graphic && !this.layer.graphics.includes(graphic)) {
      this.layer.add(graphic);
    }

    // Also add related graphics
    if (relatedGraphics) {
      relatedGraphics.forEach(rg => {
        if (rg && !this.layer.graphics.includes(rg)) {
          this.layer.add(rg);
        }
      });
    }
  }

  /**
   * Undo a REMOVE operation (add the graphic back)
   */
  private undoRemove(operation: UndoOperation): void {
    const { graphic, index, relatedGraphics } = operation.data;

    if (graphic && !this.layer.graphics.includes(graphic)) {
      // Try to restore at original index
      if (index !== undefined && index >= 0 && index < this.layer.graphics.length) {
        this.layer.graphics.add(graphic, index);
      } else {
        this.layer.add(graphic);
      }
    }

    // Also restore related graphics
    if (relatedGraphics) {
      relatedGraphics.forEach(rg => {
        if (rg && !this.layer.graphics.includes(rg)) {
          this.layer.add(rg);
        }
      });
    }
  }

  /**
   * Redo a REMOVE operation (remove the graphic)
   */
  private redoRemove(operation: UndoOperation): void {
    const { graphic, relatedGraphics } = operation.data;

    if (graphic && this.layer.graphics.includes(graphic)) {
      this.layer.remove(graphic);
    }

    // Also remove related graphics
    if (relatedGraphics) {
      relatedGraphics.forEach(rg => {
        if (rg && this.layer.graphics.includes(rg)) {
          this.layer.remove(rg);
        }
      });
    }
  }

  /**
   * Undo an UPDATE operation (restore previous state)
   */
  private undoUpdate(operation: UndoOperation): void {
    const { graphic, previousState } = operation.data;

    if (!graphic || !previousState) return;

    switch (operation.type) {
      case OperationType.UPDATE_SYMBOL:
        if (previousState.symbol) {
          graphic.symbol = previousState.symbol;
        }
        break;
      case OperationType.UPDATE_GEOMETRY:
        if (previousState.geometry) {
          graphic.geometry = previousState.geometry;
        }
        break;
      case OperationType.UPDATE_ATTRIBUTES:
        if (previousState.attributes) {
          graphic.attributes = { ...previousState.attributes };
        }
        break;
      case OperationType.UPDATE_GRAPHIC:
      default:
        // Full restore
        if (previousState.geometry) graphic.geometry = previousState.geometry;
        if (previousState.symbol) graphic.symbol = previousState.symbol;
        if (previousState.attributes) graphic.attributes = { ...previousState.attributes };
        break;
    }
  }

  /**
   * Redo an UPDATE operation (apply new state)
   */
  private redoUpdate(operation: UndoOperation): void {
    const { graphic, newState } = operation.data;

    if (!graphic || !newState) return;

    switch (operation.type) {
      case OperationType.UPDATE_SYMBOL:
        if (newState.symbol) {
          graphic.symbol = newState.symbol;
        }
        break;
      case OperationType.UPDATE_GEOMETRY:
        if (newState.geometry) {
          graphic.geometry = newState.geometry;
        }
        break;
      case OperationType.UPDATE_ATTRIBUTES:
        if (newState.attributes) {
          graphic.attributes = { ...newState.attributes };
        }
        break;
      case OperationType.UPDATE_GRAPHIC:
      default:
        // Full update
        if (newState.geometry) graphic.geometry = newState.geometry;
        if (newState.symbol) graphic.symbol = newState.symbol;
        if (newState.attributes) graphic.attributes = { ...newState.attributes };
        break;
    }
  }

  /**
   * Undo a BATCH_ADD operation
   */
  private undoBatchAdd(operation: UndoOperation): void {
    const { graphics } = operation.data;

    if (graphics) {
      graphics.forEach(g => {
        if (g && this.layer.graphics.includes(g)) {
          this.layer.remove(g);
        }
      });
    }
  }

  /**
   * Redo a BATCH_ADD operation
   */
  private redoBatchAdd(operation: UndoOperation): void {
    const { graphics } = operation.data;

    if (graphics) {
      graphics.forEach(g => {
        if (g && !this.layer.graphics.includes(g)) {
          this.layer.add(g);
        }
      });
    }
  }

  /**
   * Undo a BATCH_REMOVE operation
   */
  private undoBatchRemove(operation: UndoOperation): void {
    const { graphics, indices } = operation.data;

    if (graphics) {
      graphics.forEach((g, i) => {
        if (g && !this.layer.graphics.includes(g)) {
          const idx = indices?.[i];
          if (idx !== undefined && idx >= 0 && idx <= this.layer.graphics.length) {
            this.layer.graphics.add(g, idx);
          } else {
            this.layer.add(g);
          }
        }
      });
    }
  }

  /**
   * Redo a BATCH_REMOVE operation
   */
  private redoBatchRemove(operation: UndoOperation): void {
    const { graphics } = operation.data;

    if (graphics) {
      graphics.forEach(g => {
        if (g && this.layer.graphics.includes(g)) {
          this.layer.remove(g);
        }
      });
    }
  }

  /**
   * Undo a CLEAR_ALL operation
   */
  private undoClearAll(operation: UndoOperation): void {
    const { graphics } = operation.data;

    if (graphics) {
      graphics.forEach(g => {
        if (g && !this.layer.graphics.includes(g)) {
          this.layer.add(g);
        }
      });
    }
  }

  /**
   * Redo a CLEAR_ALL operation
   */
  private redoClearAll(operation: UndoOperation): void {
    const { graphics } = operation.data;

    if (graphics) {
      graphics.forEach(g => {
        if (g && this.layer.graphics.includes(g)) {
          this.layer.remove(g);
        }
      });
    }
  }

  /**
   * Clear all undo/redo history
   */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.notifyStateChange();
  }

  /**
   * Get current undo stack size
   */
  getUndoStackSize(): number {
    return this.undoStack.length;
  }

  /**
   * Get current redo stack size
   */
  getRedoStackSize(): number {
    return this.redoStack.length;
  }

  /**
   * Get the description of the next undo operation
   */
  getUndoDescription(): string | null {
    if (this.undoStack.length === 0) return null;
    return this.undoStack[this.undoStack.length - 1].description;
  }

  /**
   * Get the description of the next redo operation
   */
  getRedoDescription(): string | null {
    if (this.redoStack.length === 0) return null;
    return this.redoStack[this.redoStack.length - 1].description;
  }
}
