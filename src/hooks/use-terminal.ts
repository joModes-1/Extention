import { useEffect, useRef, useState, useCallback } from 'react';
import type { Terminal as XTerm } from 'xterm';

interface UseTerminalOptions {
  workspaceId: string;
  onData?: (data: string) => void;
  onExit?: (code: number) => void;
  onError?: (error: Error) => void;
}

interface UseTerminalReturn {
  terminalRef: React.RefObject<HTMLDivElement | null>;
  terminal: XTerm | null;
  isConnected: boolean;
  isConnecting: boolean;
  error: Error | null;
  write: (data: string) => void;
  clear: () => void;
  resize: (cols: number, rows: number) => void;
}

export function useTerminal(options: UseTerminalOptions): UseTerminalReturn {
  const { workspaceId, onData, onExit, onError } = options;
  const terminalRef = useRef<HTMLDivElement>(null);
  const terminal = useRef<XTerm | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // Initialize terminal
  useEffect(() => {
    let xterm: typeof import('xterm');
    let fitAddon: typeof import('xterm-addon-fit');

    const initTerminal = async () => {
      try {
        // Dynamically import xterm (avoids SSR issues)
        xterm = await import('xterm');
        fitAddon = await import('xterm-addon-fit');

        if (!terminalRef.current) return;

        // Create terminal instance
        const term = new xterm.Terminal({
          cursorBlink: true,
          fontSize: 14,
          fontFamily: 'Menlo, Monaco, "Courier New", monospace',
          theme: {
            background: '#1e1e1e',
            foreground: '#d4d4d4',
            cursor: '#d4d4d4',
            selectionBackground: '#264f78',
            black: '#000000',
            red: '#cd3131',
            green: '#0dbc79',
            yellow: '#e5e510',
            blue: '#2472c8',
            magenta: '#bc3fbc',
            cyan: '#11a8cd',
          },
          scrollback: 1000,
          convertEol: true,
        });

        // Add fit addon
        const fit = new fitAddon.FitAddon();
        term.loadAddon(fit);

        // Open terminal in container
        term.open(terminalRef.current);
        fit.fit();

        // Handle resize
        const resizeObserver = new ResizeObserver(() => {
          fit.fit();
        });
        resizeObserver.observe(terminalRef.current);

        terminal.current = term;

        return () => {
          resizeObserver.disconnect();
        };
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to initialize terminal'));
        onError?.(err instanceof Error ? err : new Error('Failed to initialize terminal'));
      }
    };

    const cleanup = initTerminal();

    return () => {
      cleanup?.then(() => {
        terminal.current?.dispose();
        terminal.current = null;
      });
    };
  }, []);

  // Connect WebSocket
  useEffect(() => {
    if (!terminal.current || !workspaceId) return;

    setIsConnecting(true);
    setError(null);

    // Connect to WebSocket
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/terminal?workspace=${workspaceId}`;
    ws.current = new WebSocket(wsUrl);

    ws.current.onopen = () => {
      setIsConnected(true);
      setIsConnecting(false);
    };

    ws.current.onclose = () => {
      setIsConnected(false);
      setIsConnecting(false);
    };

    ws.current.onerror = (_event) => {
      const err = new Error('WebSocket connection failed');
      setError(err);
      setIsConnected(false);
      setIsConnecting(false);
      onError?.(err);
    };

    ws.current.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);

        switch (message.type) {
          case 'output':
            if (message.data) {
              terminal.current?.write(message.data);
              onData?.(message.data);
            }
            break;

          case 'exit':
            onExit?.(message.code || 0);
            break;

          case 'error':
            const err = new Error(message.data || 'Terminal error');
            setError(err);
            onError?.(err);
            break;

          case 'ready':
            setIsConnected(true);
            break;
        }
      } catch {
        // Raw data, write directly
        terminal.current?.write(event.data);
        onData?.(event.data);
      }
    };

    // Handle terminal input
    terminal.current.onData((data) => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(JSON.stringify({ type: 'input', data }));
      }
    });

    // Handle terminal resize
    terminal.current.onResize(({ cols, rows }) => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(JSON.stringify({ type: 'resize', cols, rows }));
      }
    });

    return () => {
      ws.current?.close();
      ws.current = null;
    };
  }, [workspaceId, onData, onExit, onError]);

  const write = useCallback((data: string) => {
    terminal.current?.write(data);
  }, []);

  const clear = useCallback(() => {
    terminal.current?.clear();
  }, []);

  const resize = useCallback((cols: number, rows: number) => {
    terminal.current?.resize(cols, rows);
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'resize', cols, rows }));
    }
  }, []);

  return {
    terminalRef,
    terminal: terminal.current,
    isConnected,
    isConnecting,
    error,
    write,
    clear,
    resize,
  };
}
