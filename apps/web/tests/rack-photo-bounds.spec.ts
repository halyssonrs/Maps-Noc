import { expect, test } from '@playwright/test';
import { rackPhotoInset } from '../src/rackPhotoBounds';

test('remove apenas margens vazias transparentes ou brancas, sem alterar o arquivo original', () => {
  const width=100,height=70;
  const pixels = new Uint8ClampedArray(width*height*4);
  for(let y=15;y<55;y++)for(let x=10;x<90;x++){
    const i=(y*width+x)*4; pixels.set([80,90,100,255],i);
  }
  const before=pixels.slice();
  expect(rackPhotoInset(pixels,width,height)).toBe('inset(20.000% 9.000% 20.000% 9.000%)');
  expect(pixels).toEqual(before);
  const white=pixels.slice();
  for(let i=0;i<white.length;i+=4)if(white[i+3]===0)white.set([255,255,255,255],i);
  expect(rackPhotoInset(white,width,height)).toBe('inset(20.000% 9.000% 20.000% 9.000%)');
  const full = new Uint8ClampedArray(width*height*4).fill(100);
  expect(rackPhotoInset(full,width,height)).toBeUndefined();
  expect(rackPhotoInset(new Uint8ClampedArray(width*height*4),width,height)).toBeUndefined();
});

test('uma foto larga de OLT com grande margem branca não vira um selo no rack', () => {
  const pixels=new Uint8ClampedArray(100*100*4).fill(255);
  for(let y=44;y<56;y++)for(let x=5;x<95;x++)pixels.set([40,40,40,255],(y*100+x)*4);
  expect(rackPhotoInset(pixels,100,100)).toBe('inset(43.000% 4.000% 43.000% 4.000%)');
});

test('aplica o recorte visual de margem em Chromium sem substituir a foto', async ({page}) => {
  await page.goto('/');
  const result=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=200;canvas.height=120;
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#bbb';ctx.fillRect(20,20,160,80);
    const img=new Image();img.src=canvas.toDataURL();await img.decode();
    const source=img.src;
    const modulePath='/src/rackPhotoBounds.ts';
    const mod=await import(modulePath);
    mod.fitRackPhoto(img);
    return {sourceUnchanged:img.src===source,viewBox:img.style.getPropertyValue('object-view-box')};
  });
  expect(result.sourceUnchanged).toBe(true);
  expect(result.viewBox).toContain('inset(');
});
