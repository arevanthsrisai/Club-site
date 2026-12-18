"use client";
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Expand, X } from 'lucide-react';
import type { GalleryImage } from '@/types';
import Modal from '@/components/ui/Modal';
import GalleryMedia, {MediaImage} from './GalleryMedia';

export default function EventGallery({items}: {items:GalleryImage[]}) {
    const [selected,select] = useState<string|null>(null);
    const photos = items.filter(media => media.type !== 'video');
    const index = photos.findIndex(photo => photo.id === selected);
    const current = photos[index];
    const step = (amount:number) => select(photos[(index+amount+photos.length)%photos.length].id);
    return <>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(media => <div className="gallery-tile" key={media.id}>
                {media.type === 'video' ? <GalleryMedia media={media}/> :
                    <button type="button" className="relative block w-full aspect-[4/3]" onClick={()=>select(media.id)} aria-label={`Preview ${media.alt || 'event photo'}`}>
                        <MediaImage src={media.src} alt={media.alt || 'Event photo'} sizes="(max-width:640px) 100vw, (max-width:1023px) 50vw, 374px" className="absolute inset-0 h-full w-full object-cover"/>
                        <Expand aria-hidden="true" className="absolute right-3 bottom-3 bg-black/70 rounded-lg p-2" size={34}/>
                    </button>}
            </div>)}
        </div>
        {current && <Modal label="Event photo" onDismiss={()=>select(null)}>
            <div className="photo-view" onKeyDown={event=>{
                if (event.key==='ArrowRight') step(1);
                if (event.key==='ArrowLeft') step(-1);
            }}>
                <div className="relative h-[min(68dvh,760px)]" key={current.id}>
                    <MediaImage src={current.src} alt={current.alt || 'Event photo'} sizes="(max-width:1200px) 96vw, 1160px" priority className="absolute inset-0 w-full h-full object-contain"/>
                </div>
                <div className="flex items-center justify-between gap-1 p-2">
                    <button type="button" aria-label="Previous photo" disabled={photos.length<2} onClick={()=>step(-1)}><ArrowLeft/></button>
                    <span aria-live="polite" className="text-sm tabular-nums">{index+1} / {photos.length}</span>
                    <button type="button" aria-label="Next photo" disabled={photos.length<2} onClick={()=>step(1)}><ArrowRight/></button>
                    <button type="button" data-initial-focus aria-label="Close preview" onClick={()=>select(null)}><X/></button>
                </div>
            </div>
        </Modal>}
    </>;
}
