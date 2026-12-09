'use client';

import { useMemo, type ReactNode } from 'react';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { useAppearance } from '@/context/AppearanceContext';

/** Share the workspace mode with portaled menus, fields and dialogs. */
export default function WorkspaceTheme({ children }: { children: ReactNode }) {
    const { appearance } = useAppearance();
    const mode = appearance.mode as 'light' | 'dark';
    const tokens = appearance.tokens;
    const theme = useMemo(() => createTheme({
        palette: {
            mode,
            primary: { main: tokens['--signal'], contrastText: tokens['--on-signal'] },
            background: { default: tokens['--bg'], paper: tokens['--card'] },
            text: { primary: tokens['--text'], secondary: tokens['--text-2'] },
        },
        typography: { fontFamily: 'var(--f-ui)' },
        components: {
            // Outlined fields own their focus ring; avoid a second native input halo inside it.
            MuiOutlinedInput: { styleOverrides: { input: { '&:focus, &:focus-visible': { outline: 'none', boxShadow: 'none' } } } },
            // App-wide field design: filled + floating label (see src/components/Common/FilledField.module.css).
            MuiTextField: { defaultProps: { variant: 'filled' } },
            MuiFormControl: { defaultProps: { variant: 'filled' } },
            MuiSelect: { defaultProps: { variant: 'filled' } },
            MuiFilledInput: {
                styleOverrides: {
                    root: {
                        backgroundColor: 'color-mix(in oklch, var(--text) 6%, var(--card))',
                        borderTopLeftRadius: 'var(--r-control)',
                        borderTopRightRadius: 'var(--r-control)',
                        '&:hover': { backgroundColor: 'color-mix(in oklch, var(--text) 10%, var(--card))' },
                        '&.Mui-focused': { backgroundColor: 'color-mix(in oklch, var(--text) 6%, var(--card))' },
                        '&::before': { borderBottomColor: 'var(--text-3)' },
                        '&:hover:not(.Mui-disabled, .Mui-error)::before': { borderBottomColor: 'var(--text-2)' },
                        '&::after': { borderBottomColor: 'var(--signal)' },
                        '&.Mui-error::after': { borderBottomColor: 'var(--flag)' },
                        '@media (prefers-reduced-motion: reduce)': { '&::after': { transition: 'none' } },
                    },
                    input: { '&:focus, &:focus-visible': { outline: 'none', boxShadow: 'none' } },
                },
            },
            // Floated label never below 12.5px (16px × 0.78125).
            MuiInputLabel: { styleOverrides: { filled: { '&.MuiInputLabel-shrink': { transform: 'translate(12px, 6px) scale(0.78125)' } } } },
            MuiFormHelperText: { styleOverrides: { root: { fontSize: '12.5px' } } },
            // Every modal, drawer and wizard dims and blurs the page behind it; menus and selects use an invisible backdrop and stay sharp.
            MuiBackdrop: { styleOverrides: { root: { backgroundColor: tokens['--overlay'], '&:not(.MuiBackdrop-invisible)': { backdropFilter: 'blur(var(--overlay-blur))', WebkitBackdropFilter: 'blur(var(--overlay-blur))' } } } },
            MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
            MuiDialog: { styleOverrides: { paper: { backgroundImage: 'none', maxHeight: 'calc(100dvh - 32px)', '@media(max-width:600px)': { margin: 12, width: 'calc(100% - 24px)', maxWidth: 'calc(100% - 24px)' } } } },
            MuiButton: {
                styleOverrides: {
                    root: { whiteSpace: 'normal', fontWeight: 600, '@media(pointer:coarse)': { minHeight: 44 } },
                    // Same raised gradient as the app-wide action buttons in globals.css; tone follows the MUI colour.
                    contained: {
                        '--btn-tone': 'var(--signal)',
                        background: 'linear-gradient(135deg, oklch(from var(--btn-tone) calc(l - 0.07) c h) 0%, oklch(from var(--btn-tone) calc(l + 0.04) calc(c * 1.05) h) 100%)',
                        color: 'var(--on-signal)',
                        boxShadow: '0 4px 12px color-mix(in oklch, var(--btn-tone) 28%, transparent)',
                        transition: 'transform 140ms ease, box-shadow 140ms ease',
                        '&:hover': { boxShadow: '0 6px 16px color-mix(in oklch, var(--btn-tone) 36%, transparent)', transform: 'translateY(-1px)' },
                        '@media (prefers-reduced-motion: reduce)': { '&:hover': { transform: 'none' } },
                    },
                    containedSuccess: { '--btn-tone': 'var(--status-ok)' },
                    containedError: { '--btn-tone': 'var(--flag)' },
                    containedWarning: { '--btn-tone': 'var(--pending)' },
                    outlined: {
                        background: 'var(--card)',
                        boxShadow: 'var(--btn-neutral-shadow)',
                        '&:hover': { boxShadow: 'var(--btn-neutral-shadow-hover)' },
                    },
                },
            },
        },
    }), [mode, tokens]);
    return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
