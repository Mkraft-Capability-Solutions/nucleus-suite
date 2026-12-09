import {t as translateText} from '@/lib/i18n';
import Image from 'next/image';
import styles from './BrandLogo.module.css';

export default function BrandLogo({ size = 48, className }) {
    return <Image src="/images/logo-sqr.png" alt={translateText("components.BrandLogo","text_c31602f84f")} width={size} height={size} className={`${className ?? ''} ${styles.dynObjectFitBackground}`}  priority />;
}
