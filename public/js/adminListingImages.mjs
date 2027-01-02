export function renderListingImages(container, images, {busy,remove,changed}) {
  const doc = container.ownerDocument;
  container.replaceChildren(...images.map((value,index) => {
    const item = doc.createElement('div');
    item.className = 'listing-photo-item';
    const image = doc.createElement('img');
    image.src = typeof value === 'string' ? value : value.preview;
    image.alt = index ? `사진 ${index + 1}` : '대표 사진';
    const caption = doc.createElement('p');
    caption.textContent = image.alt;
    const actions = doc.createElement('div');
    function button(label, callback, unavailable = false) {
      const node = doc.createElement('button');
      node.type = 'button';
      node.className = 'admin-btn admin-btn--ghost';
      node.textContent = label;
      node.disabled = busy || unavailable;
      node.onclick = callback;
      actions.append(node);
    }
    function move(to) {
      images.splice(index,1);
      images.splice(to,0,value);
      changed();
      container.children[to]?.querySelector('button:not(:disabled)')?.focus();
    }
    button('앞으로', () => move(index - 1),!index);
    button('뒤로', () => move(index + 1),index === images.length - 1);
    if (index) button('대표로', () => move(0));
    button('삭제', () => {
      // Remove this position even if another photo has the same URL.
      images.splice(index,1);
      remove(value);
      changed();
      (container.children[Math.min(index,container.children.length-1)]?.querySelector('button:not(:disabled)') || container.parentElement.querySelector('[data-listing-image-picker]'))?.focus();
    });
    item.append(image,caption,actions);
    return item;
  }));
}
