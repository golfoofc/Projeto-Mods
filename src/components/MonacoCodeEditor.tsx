import React, { useEffect, useImperativeHandle, useRef } from 'react';
import * as monaco from 'monaco-editor';

let workersInitialized = false;

function ensureMonacoEnvironment() {
  if (workersInitialized || typeof window === 'undefined') return;
  workersInitialized = true;

  (self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      if (label === 'json') {
        return new Worker(
          new URL('monaco-editor/language/json/json.worker.js', import.meta.url),
          { type: 'module' },
        );
      }
      if (label === 'typescript' || label === 'javascript') {
        return new Worker(
          new URL('monaco-editor/language/typescript/ts.worker.js', import.meta.url),
          { type: 'module' },
        );
      }
      return new Worker(
        new URL('monaco-editor/editor/editor.worker.js', import.meta.url),
        { type: 'module' },
      );
    },
  };

  monaco.languages.register({ id: 'molang' });
  monaco.languages.setMonarchTokensProvider('molang', {
    tokenizer: {
      root: [
        [/\b(query|variable|temp|math|context|v|q|t|c)\.[a-zA-Z0-9_.]*/, 'keyword'],
        [/\b(return|for_each|loop|break|continue)\b/, 'keyword.control'],
        [/\d+(\.\d+)?/, 'number'],
        [/'[^']*'/, 'string'],
        [/[+\-*/=<>!&|?:]+/, 'operator'],
      ],
    },
  });

  monaco.languages.register({ id: 'mcfunction' });
  monaco.languages.setMonarchTokensProvider('mcfunction', {
    tokenizer: {
      root: [
        [/^#.*$/, 'comment'],
        [/^[a-zA-Z_]+/, 'keyword'],
        [/@[apres](\[[^\]]*\])?/, 'variable'],
        [/\d+(\.\d+)?/, 'number'],
      ],
    },
  });

  monaco.editor.defineTheme('bedrock-obsidian', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '64748B' },
      { token: 'keyword', foreground: '38BDF8' },
      { token: 'string', foreground: '34D399' },
      { token: 'number', foreground: 'FBBF24' },
    ],
    colors: {
      'editor.background': '#0E131D',
      'editor.foreground': '#E2E8F0',
      'editorLineNumber.foreground': '#475569',
      'editorLineNumber.activeForeground': '#94A3B8',
      'editor.selectionBackground': '#1E293B',
      'editor.lineHighlightBackground': '#151C2A',
      'editorCursor.foreground': '#10B981',
    },
  });
}

export function inferMonacoLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.molang')) return 'molang';
  if (lower.endsWith('.mcfunction')) return 'mcfunction';
  return 'plaintext';
}

export interface MonacoEditorHandle {
  undo: () => void;
  redo: () => void;
  openFind: () => void;
  openReplace: () => void;
  formatDocument: () => void;
  revealLine: (line: number, column?: number) => void;
}

interface MonacoCodeEditorProps {
  value: string;
  filePath: string;
  fontSize?: number;
  readOnly?: boolean;
  onChange: (nextValue: string) => void;
}

export const MonacoCodeEditor = React.forwardRef<MonacoEditorHandle, MonacoCodeEditorProps>(
  ({ value, filePath, fontSize = 13, readOnly = false, onChange }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
    const onChangeRef = useRef(onChange);
    const ignoreChangeRef = useRef(false);

    onChangeRef.current = onChange;

    useEffect(() => {
      if (!containerRef.current) return;
      ensureMonacoEnvironment();

      const editor = monaco.editor.create(containerRef.current, {
        value,
        language: inferMonacoLanguage(filePath),
        theme: 'bedrock-obsidian',
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize,
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        tabSize: 2,
        insertSpaces: true,
        wordWrap: 'on',
        scrollBeyondLastLine: false,
        readOnly,
        padding: { top: 12, bottom: 12 },
        lineNumbersMinChars: 3,
      });

      editorRef.current = editor;

      const sub = editor.onDidChangeModelContent(() => {
        if (ignoreChangeRef.current) return;
        onChangeRef.current(editor.getValue());
      });

      return () => {
        sub.dispose();
        editor.dispose();
        editorRef.current = null;
      };
      // Mount once per container; value/filePath synced cleanly below
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const editor = editorRef.current;
      if (!editor) return;
      const model = editor.getModel();
      if (model) {
        const nextLang = inferMonacoLanguage(filePath);
        if (model.getLanguageId() !== nextLang) {
          monaco.editor.setModelLanguage(model, nextLang);
        }
        if (model.getValue() !== value) {
          ignoreChangeRef.current = true;
          model.setValue(value);
          ignoreChangeRef.current = false;
        }
      }
    }, [filePath, value]);

    useEffect(() => {
      editorRef.current?.updateOptions({ fontSize, readOnly });
    }, [fontSize, readOnly]);

    useImperativeHandle(ref, () => ({
      undo: () => {
        editorRef.current?.trigger('toolbar', 'undo', null);
      },
      redo: () => {
        editorRef.current?.trigger('toolbar', 'redo', null);
      },
      openFind: () => {
        editorRef.current?.trigger('toolbar', 'actions.find', null);
      },
      openReplace: () => {
        editorRef.current?.trigger('toolbar', 'editor.action.startFindReplaceAction', null);
      },
      formatDocument: () => {
        editorRef.current?.getAction('editor.action.formatDocument')?.run();
      },
      revealLine: (line: number, column = 1) => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.revealLineInCenter(line);
        editor.setPosition({ lineNumber: line, column });
        editor.focus();
      },
    }));

    return (
      <div
        ref={containerRef}
        data-testid="monaco-editor-container"
        className="h-full min-h-[320px] w-full overflow-hidden rounded-b-md"
      />
    );
  },
);

MonacoCodeEditor.displayName = 'MonacoCodeEditor';
