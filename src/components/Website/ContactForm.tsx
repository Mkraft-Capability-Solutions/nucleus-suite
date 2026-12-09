'use client';
import { useState, type FormEvent } from 'react';
import { useTranslation } from '@/context/I18nContext';
import { FilledField } from '@/components/Common/FilledField';
import styles from './Website.module.css';

type Copy = { name: string; email: string; topic: string; message: string; topics: string[]; submit: string; success: string; notice: string };
export default function ContactForm({ copy }: { copy: Copy }) {
    const { t } = useTranslation();
    const [ready, setReady] = useState(false);
    function download(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const payload = {
            name: String(data.get('name') || '').trim(),
            email: String(data.get('email') || '').trim(),
            topic: String(data.get('topic') || '').trim(),
            message: String(data.get('message') || '').trim()
        };
        // The enquiry is also recorded server-side; the downloaded copy is the visitor's own confirmation.
        void fetch('/api/v1/operations/enquiries', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify(payload)
        }).catch(() => null);
        const fields = ['name', 'email', 'topic', 'message'] as const;
        const body = [
            t('components.Website.ContactForm.confirmation_heading', 'Nucleus enquiry confirmation'),
            ...fields.map(key => t('components.Website.ContactForm.confirmation_line', '{label}: {value}', { label: copy[key], value: payload[key] })),
        ].join('\n\n');
        const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = t('components.Website.ContactForm.confirmation_file_name', 'nucleus-enquiry.txt'); link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setReady(true);
    }
    return <div className={styles.contact}>
        <form onSubmit={download} onChange={() => setReady(false)}>
            <FilledField id="contact-name" name="name" autoComplete="name" required maxLength={100} pattern=".*\S.*" label={t(copy.name)} />
            <FilledField id="contact-email" name="email" type="email" autoComplete="email" required maxLength={254} label={t(copy.email)} />
            <FilledField as="select" id="contact-topic" name="topic" className={styles.contactWide} label={t(copy.topic)}>{copy.topics.map(topic => <option key={topic}>{t(topic)}</option>)}</FilledField>
            <FilledField as="textarea" id="contact-message" name="message" rows={5} required maxLength={3000} className={styles.contactWide} label={t(copy.message)} />
            <p>{t(copy.notice)}</p>
            <button className={styles.primary} type="submit">{t(copy.submit)}</button>
            {ready && <p role="status">{t(copy.success)}</p>}
        </form>
    </div>;
}
