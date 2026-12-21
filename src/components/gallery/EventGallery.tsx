"use client";
import { useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Expand, X } from 'lucide-react';
import type { GalleryImage } from '@/types';
import Modal from '@/components/ui/Modal';
import GalleryMedia, { MediaImage } from './GalleryMedia';

const ease = [0.2, 0.78, 0.24, 1] as const;
const slide = {
    enter: (direction: number) => ({ opacity: 0, x: `${direction * 12}%` }),
    center: { opacity: 1, x: '0%' },
    leave: (direction: number) => ({ opacity: 0, x: `${direction * -8}%`, transition: { duration: 0.16 } }),
};

function PhotoSlide({ photo, direction }: { photo: GalleryImage; direction: number }) {
    const present = useIsPresent();
    const reduce = useReducedMotion();
    return (
        <motion.div
            className="absolute inset-0"
            aria-hidden={!present}
            custom={direction}
            variants={slide}
            initial={reduce ? false : 'enter'}
            animate="center"
            exit={reduce ? undefined : 'leave'}
            transition={{ duration: reduce ? 0 : 0.32, ease }}
        >
            <MediaImage src={photo.src} alt={photo.alt || 'Event photo'} sizes="(max-width:1200px) 96vw, 1160px"
                priority className="absolute inset-0 w-full h-full object-contain" />
        </motion.div>
    );
}

function PhotoPreview({ photos, index, direction, onSelect, onClose }: {
    photos: GalleryImage[];
    index: number;
    direction: number;
    onSelect: (id: string, direction: number) => void;
    onClose: () => void;
}) {
    const reduce = useReducedMotion();
    const present = useIsPresent();
    const multiple = photos.length > 1;
    const current = photos[index];
    function step(amount: number) {
        if (!multiple || !amount) return;
        const next = (index + amount + photos.length) % photos.length;
        onSelect(photos[next].id, Math.sign(amount));
    }
    function handleKeys(event: KeyboardEvent) {
        if (!multiple || event.altKey || event.ctrlKey || event.metaKey) return;
        switch (event.key) {
            case 'ArrowRight': step(1); break;
            case 'ArrowLeft': step(-1); break;
            case 'Home': step(-index); break;
            case 'End': step(photos.length - index - 1); break;
            default: return;
        }
        event.preventDefault();
    }

    return (
        <Modal label="Event photo" onDismiss={onClose}>
            <motion.div
                className="photo-view showcase-panel"
                inert={!present}
                initial={reduce ? false : { opacity: 0, scale: 0.975, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, scale: 0.985, transition: { duration: 0.15 } }}
                transition={{ duration: reduce ? 0 : 0.28, ease }}
                onKeyDown={handleKeys}
            >
                <motion.div
                    className="photo-stage relative overflow-hidden select-none"
                    onDragStartCapture={event => event.preventDefault()}
                    onPanEnd={multiple ? (event, { offset, velocity }) => {
                        if (event.type === 'pointercancel' || Math.abs(offset.x) <= Math.abs(offset.y)) return;
                        const distance = Math.abs(offset.x);
                        if (distance >= 50 || (distance >= 20 && Math.abs(velocity.x) > 450)) {
                            step(offset.x < 0 ? 1 : -1);
                        }
                    } : undefined}
                >
                    <AnimatePresence initial={false} custom={direction}>
                        <PhotoSlide key={current.id} photo={current} direction={direction} />
                    </AnimatePresence>
                </motion.div>
                <div className="photo-controls flex items-center gap-2 p-3">
                    <button type="button" aria-label="Previous photo" aria-keyshortcuts="ArrowLeft" disabled={!multiple} onClick={() => step(-1)}>
                        <ArrowLeft aria-hidden="true" size={20} />
                    </button>
                    <span role="status" aria-atomic="true" className="photo-count text-sm tabular-nums text-center">
                        <span className="sr-only">Photo </span>{index + 1} / {photos.length}
                        {current.alt && <span className="sr-only">: {current.alt}</span>}
                    </span>
                    <button type="button" aria-label="Next photo" aria-keyshortcuts="ArrowRight" disabled={!multiple} onClick={() => step(1)}>
                        <ArrowRight aria-hidden="true" size={20} />
                    </button>
                    <button type="button" data-initial-focus aria-label="Close preview" onClick={onClose} className="ml-auto">
                        <X aria-hidden="true" size={20} />
                    </button>
                </div>
            </motion.div>
        </Modal>
    );
}

export default function EventGallery({ items }: { items: GalleryImage[] }) {
    const reduce = useReducedMotion();
    const [selected, select] = useState<{ id: string; direction: number } | null>(null);
    const photos = items.filter(media => media.type !== 'video');
    const index = photos.findIndex(photo => photo.id === selected?.id);

    return <>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((media, position) => (
                <motion.div
                    className="gallery-tile"
                    key={media.id}
                    initial={false}
                    whileInView={reduce ? undefined : { opacity: [0.6, 1], y: [10, 0] }}
                    viewport={{ once: true, margin: '0px 0px 50px 0px' }}
                    transition={{ duration: reduce ? 0 : 0.36, delay: reduce ? 0 : (position % 3) * 0.045, ease }}
                >
                    {media.type === 'video' ? <GalleryMedia media={media} /> : (
                        <button
                            type="button"
                            className="photo-thumb showcase-light relative block w-full aspect-[4/3]"
                            onClick={() => select({ id: media.id, direction: 0 })}
                            onPointerMove={reduce ? undefined : e => {
                                if (e.pointerType === 'touch') return;
                                const rect = e.currentTarget.getBoundingClientRect();
                                e.currentTarget.style.setProperty('--light-x', `${100 * (e.clientX - rect.left) / rect.width}%`);
                                e.currentTarget.style.setProperty('--light-y', `${100 * (e.clientY - rect.top) / rect.height}%`);
                            }}
                            aria-haspopup="dialog"
                            aria-label={`Preview ${media.alt || 'event photo'}`}
                        >
                            <MediaImage src={media.src} alt={media.alt || 'Event photo'} sizes="(max-width:640px) 100vw, (max-width:1023px) 50vw, 374px"
                                className="absolute inset-0 h-full w-full object-cover" />
                            <Expand aria-hidden="true" className="photo-expand absolute right-3 bottom-3 rounded-xl p-2.5" size={40} />
                        </button>
                    )}
                </motion.div>
            ))}
        </div>
        <AnimatePresence>
            {selected && index >= 0 && (
                <PhotoPreview
                    key="preview"
                    photos={photos}
                    index={index}
                    direction={selected.direction}
                    onSelect={(id, direction) => select({ id, direction })}
                    onClose={() => select(null)}
                />
            )}
        </AnimatePresence>
    </>;
}
